const expoPreset = require('jest-expo/jest-preset');
module.exports = {
  preset: 'jest-expo',
  // Use Lucide's real CJS build: the React Native export condition selects .mjs.
  moduleNameMapper: {
    '^lucide-react-native$': require.resolve('lucide-react-native'),
    '^lucide-react-native/icons/(.+)$': '<rootDir>/node_modules/lucide-react-native/dist/cjs/icons/$1.js',
  },
  transformIgnorePatterns: expoPreset.transformIgnorePatterns.map((pattern) =>
    pattern.replace('(?!', '(?!@rn-primitives/|nativewind/|react-native-css-interop/|')
  ),
  testMatch: ['<rootDir>/src/**/__tests__/**/*.test.ts?(x)'],
  testPathIgnorePatterns: ['/node_modules/', '/.scaffold/'],
  clearMocks: true,
};
