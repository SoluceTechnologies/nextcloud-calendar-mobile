const Sequencer = require('@jest/test-sequencer').default;

module.exports = class extends Sequencer {
  sort(tests) {
    const last = (t) => (t.path.endsWith('account.e2e.ts') ? 1 : 0);
    return super.sort(tests).sort((a, b) => last(a) - last(b));
  }
};
