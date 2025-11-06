export type GameStatus = "waiting" | "countdown" | "active" | "completed" | "resetting";

export interface Lobby {
  id: string;
  name: string;
  entryFee: number;
  games: GameSummary[];
}

export interface GameSummary {
  id: string;
  lobbyId: string;
  sequence: number;
  status: GameStatus;
  seatCount: number;
  countdownSeconds: number;
  prizePool: number;
  callIntervalSeconds: number;
  startedAt?: string;
  endedAt?: string;
}

export interface PlayerProfile {
  id: string;
  name: string;
  balance: number;
  seatCount: number;
}

export interface SeatState {
  seatNumber: number;
  playerId: string;
  playerName: string;
  completed: boolean;
  completedAt?: string;
}

export interface GameDetail extends GameSummary {
  masterCard: number[][];
  numbersCalled: number[];
  nextNumberEta: number | null;
  seats: SeatState[];
  winners: string[];
}

export interface SeatJoinPayload {
  playerId: string;
  lobbyId: string;
  gameId: string;
  seatNumber: number;
}

export interface AdminStartPayload {
  lobbyId: string;
  gameId: string;
}

export interface AdminIntervalPayload {
  lobbyId: string;
  gameId: string;
  callIntervalSeconds: number;
}
