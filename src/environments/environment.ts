export const environment = {
  production:    false,
  version:       '1.0.15.9',
  // The site: people sign in there, in the system browser.
  webUrl:        'http://127.0.0.1:8018',
  // Same origin: proxy.conf.json sends /v1 to the site, which allows no other origin.
  apiUrl:        '',
  socketUrl:     'http://localhost:3000',
  // Web Push VAPID public key — safe to expose (paired private key stays
  // server-side only, see bluvy-backend/.env VAPID_PRIVATE_KEY).
  vapidPublicKey: 'BMRsiIEhGyXTJlrOKB5_I4sRnVc8OBHvRhpC6IaKKZ0b6KVGEAlDdi9ozHs-BRd_fUw2ZnINR0tBDFfCQo3aEDE',
  features: {
    deleteAccount:      false,
    muteConversation:   false,
    deleteConversation: false,
    blockUser:          false,
  },
};
