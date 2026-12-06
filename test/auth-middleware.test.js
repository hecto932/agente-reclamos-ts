// test/auth-middleware.test.js

// Mock request object for testing
const mockRequest = {
  path: '/deploy',
  user: {
    hasPermission: (permission) => permission === 'deploy'
  }
};

// Mock response object
const mockResponse = {
  status: (code) => ({
    send: (message) => {
      expect(code).toBe(403);
      expect(message).toBe('Access denied');
    }
  })
};

// Test unauthorized access
test('Unauthorized access to /deploy endpoint', () => {
  const middleware = require('../middleware/auth-middleware');
  middleware.validateAccess(mockRequest, mockResponse, () => {});
});

// Test authorized access
test('Authorized access to /deploy endpoint', () => {
  mockRequest.user.hasPermission = () => true;
  const middleware = require('../middleware/auth-middleware');
  middleware.validateAccess(mockRequest, mockResponse, () => {});
});