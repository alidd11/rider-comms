module.exports = {
  dependencies: {
    // The private TestFlight reporter uses only the SDK's JS event transport.
    '@sentry/react-native': { platforms: { ios: null, android: null } },
  },
};
