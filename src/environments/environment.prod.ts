export const environment = {
  production:    true,
  version:       '1.0.15.9',
  // The site: people sign in there, in the system browser.
  webUrl:        'https://messenger.bluvy.app',
  apiUrl:        'https://messenger.bluvy.app',
  socketUrl:     'https://bluvy.app',
  // Web Push VAPID public key — must match VAPID_PUBLIC_KEY in the
  // production backend's env. Generate a dedicated production pair with
  // `npx web-push generate-vapid-keys` (do not reuse the dev pair from
  // environment.ts). Empty until the team provisions one; Web Push
  // subscription is skipped client-side when unset.
  vapidPublicKey: 'BALe3cPSwSmrYhq7YoCRwm1HhjkfcTYxVi2whqys2A1SAXEPTTyehTJYsS1v_9IWZrFtVRTM5hBK2vLXPNYQwJE',
  features: {
    deleteAccount:      false,
    muteConversation:   false,
    deleteConversation: false,
    blockUser:          false,
  },
};
