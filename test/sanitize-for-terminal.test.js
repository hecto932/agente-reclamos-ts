// test/sanitize-for-terminal.test.js

// Test error sanitization
const sanitizeForTerminal = require('../public/js/byok').sanitizeForTerminal;

// Test masked API key output
test('Sanitizes API key in error messages', () => {
  const input = 'Error: Invalid API key sk-ant-1234';
  const output = sanitizeForTerminal(input);
  expect(output).toBe('Error: Invalid API key sk-ant-***');
});

// Test non-string input handling
test('Handles non-string inputs gracefully', () => {
  expect(sanitizeForTerminal(42)).toBe(42);
  expect(sanitizeForTerminal({})).toBe({});
});