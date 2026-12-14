import { codeCall } from '@zf/kit';
import { setup } from 'xstate';

// Stand in for a model's proposed program. Only the candidate runs inside CodeCall.
const candidate = 'return [10, 2, 2].sort((a, b) => a - b)';

export default setup({ actors: { codeCall } }).createMachine({
  id: 'verify-sort',
  initial: 'checking',
  states: {
    checking: {
      invoke: {
        src: 'codeCall',
        input: { name: 'codemode', toolCallId: 'sort', arguments: { source: candidate } },
        onDone: ({ output }) => ({
          target:
            output.ok && JSON.stringify(output.output) === '[2,2,10]' ? 'verified' : 'rejected',
        }),
      },
    },
    verified: { type: 'final' },
    rejected: { type: 'final' },
  },
});
