const REDACTED = '[REDACTED]';

interface Channel {
  text: string;
  masked: boolean[];
  redacting: boolean;
}

interface CredentialStream {
  readonly push: (channel: string, text: string) => string;
  readonly flush: (channel: string) => string;
  readonly discard: () => void;
}

const drain = (state: Channel, count: number): string => {
  let output = '';
  for (let index = 0; index < count; index++) {
    if (state.masked[index]) {
      if (!state.redacting) {
        output += REDACTED;
      }
      state.redacting = true;
    } else {
      output += state.text[index];
      state.redacting = false;
    }
  }
  state.text = state.text.slice(count);
  state.masked = state.masked.slice(count);
  return output;
};

const matchingSuffix = (text: string, secret: string): number => {
  for (let size = Math.min(secret.length - 1, text.length); size > 0; size--) {
    if (text.endsWith(secret.slice(0, size))) {
      return size;
    }
  }
  return 0;
};

const maskMatches = (state: Channel, secrets: readonly string[]): number => {
  let pending = 0;
  for (const secret of secrets) {
    if (state.text.endsWith(secret)) {
      state.masked.fill(true, state.text.length - secret.length);
    }
    pending = Math.max(pending, matchingSuffix(state.text, secret));
  }
  return pending;
};

/** Retains only a possible secret-prefix suffix; memory per channel is bounded by secret length. */
export const credentialStream = (secrets: readonly string[]): CredentialStream => {
  const channels = new Map<string, Channel>();
  return {
    push: (channel: string, text: string): string => {
      const state = channels.get(channel) ?? { text: '', masked: [], redacting: false };
      channels.set(channel, state);
      let output = '';
      for (const character of text) {
        state.text += character;
        // Use UTF-16 offsets consistently with sealed string values.
        state.masked.push(...Array<boolean>(character.length).fill(false));
        const pending = maskMatches(state, secrets);
        output += drain(state, state.text.length - pending);
      }
      return output;
    },
    flush: (channel: string): string => {
      const state = channels.get(channel);
      if (!state) {
        return '';
      }
      channels.delete(channel);
      return drain(state, state.text.length);
    },
    discard: (): void => {
      channels.clear();
    },
  };
};
