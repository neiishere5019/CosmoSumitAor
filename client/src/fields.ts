// Input constraints mirrored from the server action request schemas
// (server/src/actions.ts). Spread these onto the matching <input>/<textarea>
// so the browser enforces the same limits the server validates.

const field = (maxLength: number, required = false) => ({
  maxLength,
  ...(required ? { required: true } : {}),
});

const FIELDS = {
  register: {
    username: field(24, true),
    password: field(64, true),
  },
  quickEnter: {
    nickname: field(24, true),
  },
  updateBio: {
    bio: field(100),
  },
  searchProfiles: {
    query: field(40),
  },
  listCollection: {
    search: field(60),
  },
  sendCards: {
    nickname: field(30, true),
  },
  avatarOptions: {
    search: field(60),
  },
  sendPassMessage: {
    body: field(200, true),
  },
  sendFansignMessage: {
    body: field(200, true),
  },
  enterFansign: {
    applicantName: field(40, true),
    contact: field(80, true),
    callAccount: field(80, true),
  },
};

// The generic parameter keeps call sites identical to the hosted version
// (actionFields<typeof Actions>()); the values above are the source of truth
// for the standalone build.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function actionFields<T>(_actions?: T): typeof FIELDS {
  return FIELDS;
}
