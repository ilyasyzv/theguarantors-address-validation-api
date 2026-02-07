import type { Config } from 'jest';

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testRegex: '.*\\.(spec|e2e-spec)\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/main.ts',
    '!src/**/*.module.ts',
    '!src/**/dto/*.ts',
    '!src/common/logging/**',
    '!src/common/config/**',
    '!src/**/address.controller.ts',
    '!src/**/health.controller.ts',
    '!src/common/middleware/**',
    '!src/common/errors/error.dto.ts',
    '!src/common/errors/http-exception.filter.ts',
  ],
  coverageDirectory: 'coverage',
  testEnvironment: 'node',
  clearMocks: true,
  restoreMocks: true,
  coverageThreshold: {
    global: {
      lines: 85,
      branches: 85,
      functions: 85,
      statements: 85,
    },
  },
};

export default config;
