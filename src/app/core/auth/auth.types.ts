export interface UserProfile {
  did:         string;
  handle:      string;
  displayName: string | null;
  avatarUrl:   string | null;
}

export interface AuthSessionResponse {
  user:   UserProfile;
  device: {
    id:       string;
    name:     string;
    platform: string;
  };
}

export interface AppTokens {
  accessToken:  string;
  refreshToken: string;
}
