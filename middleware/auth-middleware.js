const authenticate = (req, res, next) => {
  if (req.user && req.user.isAuthenticated) {
    return next();
  }
  res.status(401).json({ error: 'Unauthorized' });
};

const authorize = (allowedRoles) => (req, res, next) => {
  if (req.user && allowedRoles.includes(req.user.role)) {
    return next();
  }
  res.status(403).json({ error: 'Forbidden' });
};

export { authenticate, authorize };