const globals = Object.fromEntries(
  'process Buffer console setTimeout setInterval clearInterval URL'
    .split(' ')
    .map((k) => [k, 'readonly']),
)
export default [
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      globals,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'no-undef': 'error',
    },
  },
]
