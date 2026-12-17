import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
import os from 'os'
import { promisify } from 'util'
import mammoth from 'mammoth'

const execFileAsync = promisify(execFile)

const MAX_EXTRACTED_CHARS = 100_000
const PARSE_TIMEOUT_MS = 5000
const ALLOWED_UPLOAD_EXTS = new Set(['.pdf', '.docx', '.txt', '.md', '.csv', '.json'])
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'text/csv',
  'application/csv',
  'application/json',
  'text/json',
  'application/octet-stream',
])

export function validateUploadedFile(buffer, originalName = '', mimetype = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, error: 'Uploaded file is empty' }
  }
  if (buffer.length > 5 * 1024 * 1024) {
    return { valid: false, error: 'Uploaded file exceeds 5MB limit' }
  }

  const ext = path.extname(String(originalName || '')).toLowerCase()
  if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
    return { valid: false, error: 'Unsupported file type. Allowed: .pdf, .docx, .txt, .md, .csv, .json' }
  }
  if (mimetype && !ALLOWED_UPLOAD_MIMES.has(mimetype.toLowerCase())) {
    return { valid: false, error: `Unsupported MIME type: ${mimetype}` }
  }

  if (ext === '.pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return { valid: false, error: 'Invalid PDF file signature' }
    }
    return { valid: true }
  }

  if (ext === '.docx') {
    if (!(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) {
      return { valid: false, error: 'Invalid DOCX archive signature' }
    }
    return { valid: true }
  }

  // Reject binary / executable signatures in text files
  if (buffer.includes(0x00)) {
    return { valid: false, error: 'Binary content is not allowed in text document uploads' }
  }
  return { valid: true }
}

/**
 * Extract raw text from an uploaded buffer based on extension / mimetype.
 */
export async function extractTextFromFile(buffer, originalName = '', mimetype = '') {
  const check = validateUploadedFile(buffer, originalName, mimetype)
  if (!check.valid) {
    const err = new Error(check.error)
    err.statusCode = 415
    throw err
  }

  const ext = path.extname(originalName).toLowerCase()

  if (ext === '.pdf') {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'collabos-pdf-'))
    const pdfPath = path.join(tmpDir, 'doc.pdf')
    try {
      await fs.writeFile(pdfPath, buffer)
      const { stdout } = await execFileAsync('pdftotext', ['-layout', pdfPath, '-'], {
        maxBuffer: 2 * 1024 * 1024,
        timeout: PARSE_TIMEOUT_MS,
      })
      return normalizeExtractedText(stdout).slice(0, MAX_EXTRACTED_CHARS)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  if (ext === '.docx') {
    let timeoutHandle
    const timeoutPromise = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error('DOCX parsing timed out')), PARSE_TIMEOUT_MS)
    })
    try {
      const res = await Promise.race([
        mammoth.extractRawText({ buffer }),
        timeoutPromise,
      ])
      return normalizeExtractedText(res.value || '').slice(0, MAX_EXTRACTED_CHARS)
    } finally {
      clearTimeout(timeoutHandle)
    }
  }

  // Plaintext, Markdown, CSV, JSON
  return normalizeExtractedText(buffer.toString('utf8')).slice(0, MAX_EXTRACTED_CHARS)
}

function normalizeExtractedText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\f/g, '\n\n')
    .replace(/\u00a0/g, ' ')
    .trim()
}

/**
 * Parse CSV lines supporting quoted fields.
 */
function parseCsvRows(csvText) {
  const rows = []
  let row = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i]
    const next = csvText[i + 1]
    if (inQuotes) {
      if (ch === '"' && next === '"') { cell += '"'; i++ }
      else if (ch === '"') inQuotes = false
      else cell += ch
    } else {
      if (ch === '"') inQuotes = true
      else if (ch === ',') { row.push(cell.trim()); cell = '' }
      else if (ch === '\n') {
        row.push(cell.trim())
        if (row.some(c => c !== '')) rows.push(row)
        row = []
        cell = ''
      } else cell += ch
    }
  }
  row.push(cell.trim())
  if (row.some(c => c !== '')) rows.push(row)
  return rows
}

function detectLangHint(text) {
  const lower = text.toLowerCase()
  if (/\bpython\b|def\s+\w+\(|import\s+sys|print\(/.test(lower)) return 'python'
  if (/\btypescript\b|interface\s+\w+|:\s*(string|number|boolean)\b/.test(lower)) return 'typescript'
  if (/\bc\+\+\b|#include\s*<iostream>|std::/.test(lower)) return 'cpp'
  if (/\b#include\s*<stdio\.h>|\bprintf\(/.test(lower)) return 'c'
  return 'javascript'
}

/**
 * Extract structured questions (MCQ & Coding) from formatted text, JSON, or CSV.
 */
export function extractQuestionsFromText(rawText, filename = '') {
  const ext = path.extname(filename).toLowerCase()
  const trimmed = (rawText || '').trim()
  if (!trimmed) return { questions: [], mode: 'empty', summary: '' }

  // 1. JSON format
  if (ext === '.json' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.questions) ? parsed.questions : [])
      if (list.length > 0) {
        const normalized = list.map((q, idx) => ({
          type: q.type === 'mcq' || Array.isArray(q.options) ? 'mcq' : 'coding',
          title: q.title || `Question ${idx + 1}`,
          prompt: q.prompt || q.question || q.description || '',
          language: q.language || 'javascript',
          starterCode: q.starterCode || q.starter_code || '',
          testCases: Array.isArray(q.testCases) ? q.testCases : [],
          options: Array.isArray(q.options) ? q.options : [],
          correctOption: Number(q.correctOption ?? q.answer ?? 0),
          points: Number(q.points) || 10,
        })).filter(q => q.prompt || q.title)
        if (normalized.length > 0) {
          return { questions: normalized, mode: 'json', summary: summarizeNotesText(trimmed, filename) }
        }
      }
    } catch {
      // Fall through to text parser
    }
  }

  // 2. CSV format
  if (ext === '.csv') {
    const rows = parseCsvRows(trimmed)
    if (rows.length >= 2) {
      const headers = rows[0].map(h => h.toLowerCase())
      const col = (name) => headers.findIndex(h => h.includes(name))
      const idxType = col('type')
      const idxTitle = col('title')
      const idxPrompt = col('prompt') !== -1 ? col('prompt') : col('question')
      const idxOpts = col('option')
      const idxAns = col('answer') !== -1 ? col('answer') : col('correct')
      const idxPts = col('point')
      const idxLang = col('lang')
      const idxIn = col('input')
      const idxOut = col('output')

      if (idxPrompt !== -1 || idxTitle !== -1) {
        const questions = rows.slice(1).map((r, i) => {
          const optsRaw = idxOpts !== -1 ? r[idxOpts] : ''
          const options = optsRaw ? optsRaw.split(/\||;/).map(s => s.trim()).filter(Boolean) : []
          const isMcq = (idxType !== -1 && r[idxType]?.toLowerCase() === 'mcq') || options.length >= 2
          const ansVal = idxAns !== -1 ? r[idxAns] : '0'
          let correctOption = 0
          if (/^[A-Da-d]$/.test(ansVal)) correctOption = ansVal.toUpperCase().charCodeAt(0) - 65
          else if (!Number.isNaN(Number(ansVal))) correctOption = Number(ansVal)

          return {
            type: isMcq ? 'mcq' : 'coding',
            title: (idxTitle !== -1 && r[idxTitle]) || `Question ${i + 1}`,
            prompt: (idxPrompt !== -1 && r[idxPrompt]) || (idxTitle !== -1 && r[idxTitle]) || '',
            language: (idxLang !== -1 && r[idxLang]) || 'javascript',
            starterCode: '',
            testCases: (!isMcq && idxOut !== -1 && r[idxOut])
              ? [{ id: `tc-${i}-1`, input: (idxIn !== -1 ? r[idxIn] : '') || '', expectedOutput: r[idxOut], isHidden: false }]
              : [],
            options,
            correctOption: Math.max(0, correctOption),
            points: (idxPts !== -1 && Number(r[idxPts])) || (isMcq ? 10 : 20),
          }
        }).filter(q => q.prompt)
        if (questions.length > 0) {
          return { questions, mode: 'csv', summary: summarizeNotesText(trimmed, filename) }
        }
      }
    }
  }

  // 3. Structured Text / Markdown / PDF / DOCX question parser
  const parsedExplicit = parseFormattedQuestions(trimmed)
  if (parsedExplicit.length > 0) {
    return {
      questions: parsedExplicit,
      mode: 'structured',
      summary: summarizeNotesText(trimmed, filename),
    }
  }

  // 4. Unstructured Lecture Notes -> Auto-generate quiz & coding questions from content
  const generated = generateQuestionsFromNotes(trimmed, filename)
  return {
    questions: generated,
    mode: 'generated_from_notes',
    summary: summarizeNotesText(trimmed, filename),
  }
}

function parseFormattedQuestions(text) {
  // Split blocks starting with Q1., Q1), Question 1:, 1., 1), Problem 1:
  const lines = text.split('\n')
  const blocks = []
  let current = []

  const questionStartRe = /^(?:#{1,4}\s*)?(?:(?:Question|Q|Problem|Task|Exercise)\s*#?\s*\d+\s*[:.)\-]|(?:\d{1,3})\s*[.)]\s+\S)/i

  for (const line of lines) {
    if (questionStartRe.test(line.trim())) {
      if (current.length > 0) blocks.push(current.join('\n'))
      current = [line]
    } else {
      current.push(line)
    }
  }
  if (current.length > 0) blocks.push(current.join('\n'))

  const extracted = []

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i].trim()
    if (!questionStartRe.test(block)) continue

    // Check for MCQ options (A. / A) / (A) / a) / - [ ] / - [x])
    const optMatches = [...block.matchAll(/^\s*(?:([A-Da-d])[.)]|\(([A-Da-d])\)|-\s*\[([ xX])\])\s+(.+)$/gm)]

    if (optMatches.length >= 2) {
      const firstOptIdx = block.search(/^\s*(?:[A-Da-d][.)]|\([A-Da-d]\)|-\s*\[[ xX]\])\s+/m)
      let rawPrompt = block.slice(0, firstOptIdx).trim()
      rawPrompt = rawPrompt.replace(/^(?:#{1,4}\s*)?(?:(?:Question|Q|Problem)\s*#?\s*\d+\s*[:.)\-]?|\d{1,3}\s*[.)])\s*/i, '').trim()

      // Points marker e.g. [10 pts] or (5 points)
      const ptsMatch = block.match(/[\[(](\d+)\s*(?:pts|points|marks)[\])]/i)
      const points = ptsMatch ? Number(ptsMatch[1]) : 10

      let correctOption = 0
      const options = optMatches.slice(0, 6).map((m, idx) => {
        let optText = (m[4] || '').trim()
        if (m[3] && m[3].toLowerCase() === 'x') correctOption = idx
        if (/\*\s*$|\(correct\)/i.test(optText)) {
          correctOption = idx
          optText = optText.replace(/\*\s*$|\(correct\)/gi, '').trim()
        }
        return optText
      })

      // Explicit Answer line: Answer: B / Ans: C / Correct: 2
      const ansMatch = block.match(/(?:Answer|Ans|Correct(?:\s+Answer)?|Key)\s*[:\-]\s*(?:Option\s*)?([A-Da-d]|[1-6])/i)
      if (ansMatch) {
        const token = ansMatch[1]
        if (/^[A-Da-d]$/.test(token)) correctOption = token.toUpperCase().charCodeAt(0) - 65
        else correctOption = Math.max(0, Number(token) - 1)
      }

      if (rawPrompt && options.length >= 2) {
        extracted.push({
          type: 'mcq',
          title: rawPrompt.split('\n')[0].slice(0, 70),
          prompt: rawPrompt,
          options,
          correctOption: Math.min(Math.max(0, correctOption), options.length - 1),
          points,
          language: 'javascript',
          starterCode: '',
          testCases: [],
        })
      }
      continue
    }

    // Check if this block looks like a Coding problem
    const looksCoding = /\b(input|output|stdin|stdout|example|sample|write a (?:program|function)|implement|code|complexity|constraints)\b|```/i.test(block)
    if (looksCoding) {
      let cleanBlock = block.replace(/^(?:#{1,4}\s*)?(?:(?:Question|Q|Problem|Task|Exercise)\s*#?\s*\d+\s*[:.)\-]?|\d{1,3}\s*[.)])\s*/i, '').trim()
      const ptsMatch = cleanBlock.match(/[\[(](\d+)\s*(?:pts|points|marks)[\])]/i)
      const points = ptsMatch ? Number(ptsMatch[1]) : 20

      // Extract starter code block if fenced
      let starterCode = ''
      let lang = detectLangHint(cleanBlock)
      const codeBlockMatch = cleanBlock.match(/```(\w+)?\n([\s\S]*?)```/)
      if (codeBlockMatch) {
        if (codeBlockMatch[1]) {
          const fence = codeBlockMatch[1].toLowerCase()
          if (fence === 'py' || fence === 'python') lang = 'python'
          else if (fence === 'ts' || fence === 'typescript') lang = 'typescript'
          else if (fence === 'cpp' || fence === 'c++') lang = 'cpp'
          else if (fence === 'c') lang = 'c'
          else if (fence === 'js' || fence === 'javascript') lang = 'javascript'
        }
        starterCode = codeBlockMatch[2].trim()
      }

      // Extract Input / Output pairs
      const testCases = []
      const ioPairs = [...cleanBlock.matchAll(/(?:Sample\s*)?Input\s*(?:\d+)?\s*:\s*([^\n]+(?:\n(?!(?:Sample\s*)?Output)[^\n]+)*)\s*(?:Sample\s*)?Output\s*(?:\d+)?\s*:\s*([^\n]+)/gi)]
      ioPairs.forEach((m, idx) => {
        testCases.push({
          id: `tc-${i}-${idx}`,
          input: m[1].trim() + '\n',
          expectedOutput: m[2].trim(),
          isHidden: idx >= 2,
        })
      })

      const firstLine = cleanBlock.split('\n')[0].trim()
      extracted.push({
        type: 'coding',
        title: firstLine.slice(0, 70) || `Coding Problem ${extracted.length + 1}`,
        prompt: cleanBlock,
        language: lang,
        starterCode,
        testCases,
        options: [],
        correctOption: 0,
        points,
      })
    }
  }

  return extracted
}

/**
 * Generate real comprehension MCQs & coding exercises from unstructured lecture notes.
 */
function generateQuestionsFromNotes(text, filename = '') {
  const questions = []
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)

  // Extract definition pairs: "Term: Explanation" or "**Term** - Explanation" or "Term is a ..."
  const concepts = []
  for (const line of lines) {
    if (line.startsWith('#') || line.startsWith('```')) continue
    const clean = line.replace(/^[-*•]\s*/, '').replace(/\*\*/g, '')

    const colonMatch = clean.match(/^([A-Za-z][A-Za-z0-9\s/().-]{2,40})\s*[:\-–]\s+(.{18,220})$/)
    if (colonMatch) {
      concepts.push({ term: colonMatch[1].trim(), def: colonMatch[2].trim() })
      continue
    }

    const isMatch = clean.match(/^([A-Za-z][A-Za-z0-9\s/().-]{2,35})\s+(?:is|are|refers to|means)\s+(.{18,200})$/i)
    if (isMatch) {
      concepts.push({ term: isMatch[1].trim(), def: isMatch[2].trim() })
    }
  }

  // Build MCQs from concepts using other concepts as distractors
  const uniqueConcepts = []
  const seenTerms = new Set()
  for (const c of concepts) {
    const key = c.term.toLowerCase()
    if (!seenTerms.has(key)) {
      seenTerms.add(key)
      uniqueConcepts.push(c)
    }
  }

  const fallbackDistractors = [
    'A synchronous blocking lock mechanism for single-threaded loops',
    'A CSS layout utility used only for static print stylesheets',
    'A manual memory deallocation directive in legacy assembly',
    'An unindexed binary blob format without schema metadata',
  ]

  const maxMcqs = Math.min(6, uniqueConcepts.length)
  for (let i = 0; i < maxMcqs; i++) {
    const target = uniqueConcepts[i]
    const otherDefs = uniqueConcepts
      .filter((_, j) => j !== i)
      .map(c => c.def)
      .slice(0, 3)

    while (otherDefs.length < 3) {
      otherDefs.push(fallbackDistractors[otherDefs.length % fallbackDistractors.length])
    }

    const correctIdx = i % 4
    const options = [...otherDefs]
    options.splice(correctIdx, 0, target.def)

    questions.push({
      type: 'mcq',
      title: `Concept Check: ${target.term}`,
      prompt: `Based on the uploaded notes (${filename || 'study material'}), which statement best describes "${target.term}"?`,
      options: options.slice(0, 4),
      correctOption: correctIdx,
      points: 10,
      language: 'javascript',
      starterCode: '',
      testCases: [],
    })
  }

  // Extract fenced code snippets into a practical coding task
  const codeSnippets = [...text.matchAll(/```(\w+)?\n([\s\S]*?)```/g)]
  if (codeSnippets.length > 0) {
    const first = codeSnippets[0]
    const lang = first[1] ? detectLangHint(first[1]) : detectLangHint(first[2])
    questions.push({
      type: 'coding',
      title: `Practice Implementation (${filename || 'Notes'})`,
      prompt: `Review the code concept from the uploaded notes and complete or test the implementation below.`,
      language: lang,
      starterCode: first[2].trim(),
      testCases: [],
      options: [],
      correctOption: 0,
      points: 20,
    })
  }

  // Always ensure at least 1 meaningful coding/concept question if text was very prose-heavy
  if (questions.length === 0 && lines.length > 0) {
    const sentences = text.split(/(?<=[.!?])\s+/).filter(s => s.length > 35 && s.length < 220)
    if (sentences.length >= 1) {
      questions.push({
        type: 'mcq',
        title: `Key Takeaway: ${filename || 'Document'}`,
        prompt: `Which of the following statements is directly supported by "${filename || 'the uploaded document'}"?`,
        options: [
          sentences[0].trim(),
          'None of the concepts apply to modern software systems.',
          'The document strictly forbids modular architecture and testing.',
          'All state must be discarded on every single client request.',
        ],
        correctOption: 0,
        points: 10,
        language: 'javascript',
        starterCode: '',
        testCases: [],
      })
    }
  }

  return questions
}

/**
 * Build a clean Markdown summary from extracted document text for the Notes Hub.
 */
export function summarizeNotesText(rawText, filename = 'Uploaded Document') {
  const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean)
  const headings = lines.filter(l => l.startsWith('#')).slice(0, 10)
  const bullets = lines.filter(l => /^[-*•]\s+/.test(l)).slice(0, 15)
  const wordCount = rawText.split(/\s+/).filter(Boolean).length

  let md = `# ${filename}\n`
  md += `_Extracted ${wordCount} words_\n\n`
  if (headings.length > 0) {
    md += `## Outline\n${headings.map(h => `- ${h.replace(/^#+\s*/, '')}`).join('\n')}\n\n`
  }
  if (bullets.length > 0) {
    md += `## Key Points\n${bullets.join('\n')}\n\n`
  }
  md += `## Full Extracted Content\n\n${rawText.slice(0, 45000)}`
  return md
}
