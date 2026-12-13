export interface DanceEvent {
  id: string;
  name: string;
  place: string;
  time: string;
  createdAt: any;
  instagramUrl?: string;
}

export interface VoterInfo {
  uid: string;
  displayName: string;
  email?: string;
  deviceId?: string;
}

export interface SongRequest {
  id: string;
  title: string;
  artist: string;
  creatorId: string;
  creatorName: string;
  creatorEmail: string;
  creatorDeviceId?: string;
  createdAt: any; // Firestore Timestamp or number (epoch)
  updatedAt: any; // Firestore Timestamp or number (epoch)
  status: 'pending' | 'approved' | 'rejected' | 'played' | 'deleted';
  votesCount: number;
  dancePart?: 'Hook 1' | 'Hook 2' | 'Breakdance' | 'none';
  youtubeUrl?: string;
  timestamp?: string;
  eventId?: string; // Links song requests to a specific event
  voterUids?: string[];
  voterDevices?: string[];
  voters?: VoterInfo[];
}

export interface Vote {
  voterId: string;
  voterName: string;
  deviceId?: string;
  createdAt: any; // Firestore Timestamp or number (epoch)
}
