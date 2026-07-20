import puppeteer from 'puppeteer';

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  
  // Navigate to landing page
  await page.goto('http://localhost:5173');
  
  // Fill the join form
  await page.type('input[placeholder="Harsh"]', 'TestUser');
  await page.click('button:has-text("Enter Workspace")');
  
  // Wait for editor page to load
  await page.waitForSelector('.monaco-editor', { timeout: 10000 });
  
  // Try typing in the editor
  await page.click('.monaco-editor');
  await page.keyboard.type('hello world');
  
  // Check what's in the editor
  const text = await page.evaluate(() => {
    return window.monaco.editor.getModels()[0].getValue();
  });
  
  console.log('Editor text:', text);
  
  // Check console errors
  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  
  await new Promise(r => setTimeout(r, 2000));
  console.log('Console errors:', errors);
  
  await browser.close();
})();
