import EventEmitter from "events";
import { Server as IOServer } from "socket.io";
import { v4 as uuid } from "uuid";
import Database from "better-sqlite3";
import type { GameDetail, GameStatus, Lobby, SeatJoinPayload } from "../lib/types";
import { getDb } from "./database";
import { generateSeed, nowIso, seededCard, seededSequence } from "./utils";

type GameRuntime = {
  countdownTimer?: NodeJS.Timeout;
  countdownRemaining: number;
  numberTimer?: NodeJS.Timeout;
  nextCallIndex: number;
  numberSequence: number[];
  nextNumberEta: number | null;
};

type LobbyRuntime = {
  gameRuntimes: Map<string, GameRuntime>;
};

const DEFAULT_BALANCE = 5000;
const MAX_SEATS_PER_PLAYER = 2;
const SEAT_TARGET = 15;
const DEFAULT_COUNTDOWN_SECONDS = 60;

class GameEngine extends EventEmitter {
  private db: Database.Database;

  private io: IOServer | null = null;

  private lobbyRuntimes: Map<string, LobbyRuntime> = new Map();

  constructor() {
    super();
    this.db = getDb();
    this.ensureSeedData();
    this.bootstrapExistingGames();
  }

  attachIo(io: IOServer) {
    this.io = io;
  }

  private ensureSeedData() {
    const lobbyCount = this.db.prepare("SELECT COUNT(*) as count FROM lobbies").get() as { count: number };
    if (!lobbyCount || lobbyCount.count === 0) {
      const now = nowIso();
      const lobbyStmt = this.db.prepare("INSERT INTO lobbies (id, name, entry_fee, created_at) VALUES (?, ?, ?, ?)");
      const lobbyDefinitions = [
        { id: "lobby-5", name: "Green Room", entryFee: 500 },
        { id: "lobby-10", name: "Gold Room", entryFee: 1000 },
        { id: "lobby-25", name: "Platinum Room", entryFee: 2500 }
      ];
      const insertGameStmt = this.db.prepare(
        "INSERT INTO games (id, lobby_id, sequence, status, seat_count, prize_pool, countdown_seconds, call_interval_seconds, created_at) VALUES (?, ?, ?, 'waiting', 0, 0, 0, 5, ?)"
      );

      const insertMany = this.db.transaction(() => {
        lobbyDefinitions.forEach((definition) => {
          lobbyStmt.run(definition.id, definition.name, definition.entryFee, now);
          for (let sequence = 1; sequence <= 4; sequence += 1) {
            insertGameStmt.run(uuid(), definition.id, sequence, now);
          }
        });
      });

      insertMany();
    }
  }

  private bootstrapExistingGames() {
    const games = this.db
      .prepare("SELECT id, lobby_id as lobbyId FROM games")
      .all() as { id: string; lobbyId: string }[];

    games.forEach(({ id, lobbyId }) => {
      this.getLobbyRuntime(lobbyId).gameRuntimes.set(id, {
        countdownRemaining: 0,
        nextCallIndex: 0,
        numberSequence: [],
        nextNumberEta: null
      });
    });
  }

  private getLobbyRuntime(lobbyId: string): LobbyRuntime {
    let runtime = this.lobbyRuntimes.get(lobbyId);
    if (!runtime) {
      runtime = { gameRuntimes: new Map() };
      this.lobbyRuntimes.set(lobbyId, runtime);
    }
    return runtime;
  }

  async ensurePlayer(playerId: string | null, name: string): Promise<{ id: string; name: string; balance: number; seatCount: number }> {
    const now = nowIso();
    if (playerId) {
      const existing = this.db
        .prepare("SELECT id, name, balance FROM players WHERE id = ?")
        .get(playerId) as { id: string; name: string; balance: number } | undefined;
      if (existing) {
        if (existing.name !== name) {
          this.db.prepare("UPDATE players SET name = ?, updated_at = ? WHERE id = ?").run(name, now, playerId);
        }
        const refreshed = this.listPlayer(existing.id);
        if (!refreshed) {
          throw new Error("player-not-found");
        }
        return refreshed;
      }
    }

    const id = uuid();
    this.db
      .prepare("INSERT INTO players (id, name, balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, name, DEFAULT_BALANCE, now, now);
    const created = this.listPlayer(id);
    if (!created) {
      throw new Error("player-create-failed");
    }
    return created;
  }

  getLobbies(): Lobby[] {
    const lobbies = this.db
      .prepare("SELECT id, name, entry_fee as entryFee FROM lobbies ORDER BY entry_fee ASC")
      .all() as { id: string; name: string; entryFee: number }[];

    const gamesStmt = this.db.prepare(
      "SELECT id, lobby_id as lobbyId, sequence, status, seat_count as seatCount, countdown_seconds as countdownSeconds, prize_pool as prizePool, call_interval_seconds as callIntervalSeconds, started_at as startedAt, ended_at as endedAt FROM games WHERE lobby_id = ? ORDER BY sequence ASC"
    );

    return lobbies.map((lobby) => {
      const games = gamesStmt.all(lobby.id) as Lobby["games"];
      return {
        ...lobby,
        games
      };
    });
  }

  getGame(gameId: string): GameDetail | null {
    const game = this.db
      .prepare(
        "SELECT id, lobby_id as lobbyId, sequence, status, seat_count as seatCount, countdown_seconds as countdownSeconds, prize_pool as prizePool, call_interval_seconds as callIntervalSeconds, master_card as masterCard, numbers_called as numbersCalled, winners, started_at as startedAt, ended_at as endedAt FROM games WHERE id = ?"
      )
      .get(gameId) as any;

    if (!game) {
      return null;
    }

    const seats = this.db
      .prepare(
        "SELECT seat_number as seatNumber, player_id as playerId, player_name as playerName, completed, completed_at as completedAt FROM seats WHERE game_id = ? ORDER BY seat_number ASC"
      )
      .all(gameId) as any[];

    const runtime = this.getLobbyRuntime(game.lobbyId).gameRuntimes.get(gameId);
    const masterCard = game.masterCard ? (JSON.parse(game.masterCard) as number[][]) : Array.from({ length: 15 }, () => Array(5).fill(null));
    const numbersCalled = JSON.parse(game.numbersCalled || "[]") as number[];
    const winnerIds = JSON.parse(game.winners || "[]") as string[];
    const winners = winnerIds.map((id: string) => {
      const seat = seats.find((s) => s.playerId === id);
      return seat ? seat.playerName : id;
    });

    return {
      id: game.id,
      lobbyId: game.lobbyId,
      sequence: game.sequence,
      status: game.status as GameStatus,
      seatCount: game.seatCount,
      countdownSeconds: runtime?.countdownRemaining ?? game.countdownSeconds,
      prizePool: game.prizePool,
      callIntervalSeconds: game.callIntervalSeconds,
      startedAt: game.startedAt ?? undefined,
      endedAt: game.endedAt ?? undefined,
      masterCard,
      numbersCalled,
      seats,
      winners,
      nextNumberEta: runtime?.nextNumberEta ?? null
    };
  }

  private broadcastLobby(lobbyId: string) {
    const lobbyPayload = this.getLobbyById(lobbyId);
    if (this.io) {
      this.io.to(lobbyId).emit("lobby:update", { lobbyId, payload: lobbyPayload });
      this.io.emit("lobbies:refresh", this.getLobbies());
    }
  }

  private broadcastGame(gameId: string) {
    if (this.io) {
      this.io.to(gameId).emit("game:update", { gameId, payload: this.getGame(gameId) });
    }
  }

  private pushPlayerUpdate(playerId: string) {
    if (!this.io) {
      return;
    }
    const profile = this.listPlayer(playerId);
    if (profile) {
      this.io.to(`player:${playerId}`).emit("player:update", profile);
    }
  }

  getLobbyById(lobbyId: string) {
    const lobby = this.db
      .prepare("SELECT id, name, entry_fee as entryFee FROM lobbies WHERE id = ?")
      .get(lobbyId) as any;

    if (!lobby) {
      return null;
    }

    const games = this.db
      .prepare(
        "SELECT id, lobby_id as lobbyId, sequence, status, seat_count as seatCount, countdown_seconds as countdownSeconds, prize_pool as prizePool, call_interval_seconds as callIntervalSeconds, started_at as startedAt, ended_at as endedAt FROM games WHERE lobby_id = ? ORDER BY sequence ASC"
      )
      .all(lobbyId);

    return {
      ...lobby,
      games
    };
  }

  private updateCountdown(gameId: string, lobbyId: string, remaining: number) {
    this.db.prepare("UPDATE games SET countdown_seconds = ? WHERE id = ?").run(remaining, gameId);
    const runtime = this.getLobbyRuntime(lobbyId).gameRuntimes.get(gameId);
    if (runtime) {
      runtime.countdownRemaining = remaining;
    }
    this.broadcastGame(gameId);
  }

  private clearCountdown(gameId: string, lobbyId: string) {
    const runtime = this.getLobbyRuntime(lobbyId).gameRuntimes.get(gameId);
    if (runtime?.countdownTimer) {
      clearInterval(runtime.countdownTimer);
      runtime.countdownTimer = undefined;
    }
    this.updateCountdown(gameId, lobbyId, 0);
  }

  private clearNumberTimer(gameId: string, lobbyId: string) {
    const runtime = this.getLobbyRuntime(lobbyId).gameRuntimes.get(gameId);
    if (runtime?.numberTimer) {
      clearInterval(runtime.numberTimer);
      runtime.numberTimer = undefined;
    }
    if (runtime) {
      runtime.nextNumberEta = null;
    }
  }

  private seatCountForPlayer(playerId: string, gameId: string) {
    const row = this.db
      .prepare("SELECT COUNT(*) as count FROM seats WHERE player_id = ? AND game_id = ?")
      .get(playerId, gameId) as { count: number };
    return row.count;
  }

  joinSeat(payload: SeatJoinPayload & { playerName: string }): { success: boolean; message?: string } {
    const { playerId, playerName, gameId, seatNumber } = payload;
    const gameRow = this.db
      .prepare("SELECT id, lobby_id as lobbyId, status, seat_count as seatCount FROM games WHERE id = ?")
      .get(gameId) as { id: string; lobbyId: string; status: GameStatus; seatCount: number } | undefined;

    if (!gameRow) {
      return { success: false, message: "Game not found" };
    }

    if (gameRow.status !== "waiting" && gameRow.status !== "countdown") {
      return { success: false, message: "Game already started" };
    }

    if (seatNumber < 1 || seatNumber > SEAT_TARGET) {
      return { success: false, message: "Seat number invalid" };
    }

    const existingSeat = this.db
      .prepare("SELECT id FROM seats WHERE game_id = ? AND seat_number = ?")
      .get(gameId, seatNumber) as { id: string } | undefined;
    if (existingSeat) {
      return { success: false, message: "Seat already taken" };
    }

    const takenCount = this.seatCountForPlayer(playerId, gameId);
    if (takenCount >= MAX_SEATS_PER_PLAYER) {
      return { success: false, message: "Seat limit reached" };
    }

    const lobby = this.db
      .prepare("SELECT entry_fee as entryFee FROM lobbies WHERE id = ?")
      .get(gameRow.lobbyId) as { entryFee: number } | undefined;
    if (!lobby) {
      return { success: false, message: "Lobby not found" };
    }

    const player = this.db
      .prepare("SELECT balance FROM players WHERE id = ?")
      .get(playerId) as { balance: number } | undefined;
    if (!player) {
      return { success: false, message: "Player missing" };
    }

    if (player.balance < lobby.entryFee) {
      return { success: false, message: "Insufficient balance" };
    }

    const seatId = uuid();
    const now = nowIso();
    const seatRowStub = JSON.stringify([null, null, null, null, null]);

    const txn = this.db.transaction(() => {
      this.db.prepare("UPDATE players SET balance = balance - ?, updated_at = ? WHERE id = ?").run(lobby.entryFee, now, playerId);
      this.db
        .prepare("INSERT INTO transactions (id, player_id, game_id, delta, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(uuid(), playerId, gameId, -lobby.entryFee, "seat-purchase", now);
      this.db
        .prepare(
          "INSERT INTO seats (id, game_id, seat_number, player_id, player_name, row_values, joined_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .run(seatId, gameId, seatNumber, playerId, playerName, seatRowStub, now);
      this.db.prepare("UPDATE games SET seat_count = seat_count + 1, prize_pool = prize_pool + ? WHERE id = ?").run(lobby.entryFee, gameId);
    });

    txn();

    this.broadcastGame(gameId);
    this.broadcastLobby(gameRow.lobbyId);
    this.emit("seat:joined", { gameId, lobbyId: gameRow.lobbyId, seatNumber });
    this.pushPlayerUpdate(playerId);

    const updatedCountRow = this.db
      .prepare("SELECT seat_count as seatCount FROM games WHERE id = ?")
      .get(gameId) as { seatCount: number };

    if (updatedCountRow.seatCount >= SEAT_TARGET) {
      this.beginCountdown(gameId, gameRow.lobbyId);
    }

    return { success: true };
  }

  private beginCountdown(gameId: string, lobbyId: string, seconds: number = DEFAULT_COUNTDOWN_SECONDS) {
    const runtime = this.getLobbyRuntime(lobbyId).gameRuntimes.get(gameId);
    if (runtime?.countdownTimer) {
      return;
    }

    const state = runtime ?? {
      countdownRemaining: seconds,
      nextCallIndex: 0,
      numberSequence: [],
      nextNumberEta: null
    };

    state.countdownRemaining = seconds;
    this.getLobbyRuntime(lobbyId).gameRuntimes.set(gameId, state);

    this.db.prepare("UPDATE games SET status = 'countdown', countdown_seconds = ? WHERE id = ?").run(seconds, gameId);
    this.broadcastGame(gameId);
    this.broadcastLobby(lobbyId);

    const timer = setInterval(() => {
      state.countdownRemaining -= 1;
      this.updateCountdown(gameId, lobbyId, state.countdownRemaining);

      if (state.countdownRemaining <= 0) {
        this.clearCountdown(gameId, lobbyId);
        this.startGame(gameId);
      }
    }, 1000);

    state.countdownTimer = timer;
  }

  startGame(gameId: string) {
    const game = this.db
      .prepare(
        "SELECT id, lobby_id as lobbyId, status, seat_count as seatCount, call_interval_seconds as callIntervalSeconds FROM games WHERE id = ?"
      )
      .get(gameId) as { id: string; lobbyId: string; status: GameStatus; seatCount: number; callIntervalSeconds: number } | undefined;

    if (!game) {
      return;
    }

    if (game.status === "active") {
      return;
    }

    const runtime = this.getLobbyRuntime(game.lobbyId).gameRuntimes.get(gameId) ?? {
      countdownRemaining: 0,
      nextCallIndex: 0,
      numberSequence: [],
      nextNumberEta: null
    };

    this.clearCountdown(gameId, game.lobbyId);
    this.clearNumberTimer(gameId, game.lobbyId);

    const seed = generateSeed();
    const masterCard = seededCard(seed);
    const numberSequence = seededSequence(seed);
    runtime.numberSequence = numberSequence;
    runtime.nextCallIndex = 0;

    this.db
      .prepare(
        "UPDATE games SET status = 'active', master_seed = ?, master_card = ?, numbers_called = '[]', winners = '[]', started_at = ?, countdown_seconds = 0 WHERE id = ?"
      )
      .run(String(seed), JSON.stringify(masterCard), nowIso(), gameId);

    const seats = this.db
      .prepare("SELECT seat_number as seatNumber FROM seats WHERE game_id = ?")
      .all(gameId) as { seatNumber: number }[];

    const seatUpdateStmt = this.db.prepare("UPDATE seats SET row_values = ? WHERE game_id = ? AND seat_number = ?");
    const tx = this.db.transaction(() => {
      seats.forEach(({ seatNumber }) => {
        const row = masterCard[seatNumber - 1];
        seatUpdateStmt.run(JSON.stringify(row), gameId, seatNumber);
      });
    });
    tx();

    this.getLobbyRuntime(game.lobbyId).gameRuntimes.set(gameId, runtime);

    this.broadcastGame(gameId);
    this.broadcastLobby(game.lobbyId);

    this.scheduleNextNumber(gameId);
  }

  private scheduleNextNumber(gameId: string) {
    const game = this.db
      .prepare("SELECT lobby_id as lobbyId, call_interval_seconds as callIntervalSeconds, status FROM games WHERE id = ?")
      .get(gameId) as { lobbyId: string; callIntervalSeconds: number; status: GameStatus } | undefined;
    if (!game || game.status !== "active") {
      return;
    }

    const runtime = this.getLobbyRuntime(game.lobbyId).gameRuntimes.get(gameId);
    if (!runtime) {
      return;
    }

    const startTime = Date.now();
    runtime.nextNumberEta = startTime + game.callIntervalSeconds * 1000;
    this.broadcastGame(gameId);

    const timer = setInterval(() => {
      const next = runtime.numberSequence[runtime.nextCallIndex];
      runtime.nextCallIndex += 1;
      this.processNumberCall(gameId, next);

      if (runtime.nextCallIndex >= runtime.numberSequence.length) {
        this.clearNumberTimer(gameId, game.lobbyId);
        this.completeGame(gameId);
        return;
      }

      runtime.nextNumberEta = Date.now() + game.callIntervalSeconds * 1000;
      this.broadcastGame(gameId);
    }, game.callIntervalSeconds * 1000);

    runtime.numberTimer = timer;
  }

  private processNumberCall(gameId: string, number: number) {
    const gameRow = this.db
      .prepare(
        "SELECT lobby_id as lobbyId, numbers_called as numbersCalled, master_card as masterCard, prize_pool as prizePool, status FROM games WHERE id = ?"
      )
      .get(gameId) as any;

    if (!gameRow || gameRow.status !== "active") {
      return;
    }

    const numbersCalled = JSON.parse(gameRow.numbersCalled || "[]") as number[];
    numbersCalled.push(number);

    this.db.prepare("UPDATE games SET numbers_called = ? WHERE id = ?").run(JSON.stringify(numbersCalled), gameId);

    const seats = this.db
      .prepare(
        "SELECT seat_number as seatNumber, player_id as playerId, player_name as playerName, row_values as rowValues, completed FROM seats WHERE game_id = ?"
      )
      .all(gameId) as any[];

    const winners: string[] = [];

    seats.forEach((seat) => {
      if (seat.completed) {
        winners.push(seat.playerId);
        return;
      }
      const rowValues = JSON.parse(seat.rowValues) as number[];
      const isWinner = rowValues.every((value) => numbersCalled.includes(value));
      if (isWinner) {
        winners.push(seat.playerId);
        this.db
          .prepare("UPDATE seats SET completed = 1, completed_at = ? WHERE game_id = ? AND seat_number = ?")
          .run(nowIso(), gameId, seat.seatNumber);
      }
    });

    if (winners.length > 0) {
      this.db.prepare("UPDATE games SET winners = ?, numbers_called = ? WHERE id = ?").run(JSON.stringify(winners), JSON.stringify(numbersCalled), gameId);
      this.broadcastGame(gameId);
      this.completeGame(gameId);
    } else {
      this.broadcastGame(gameId);
    }
  }

  private completeGame(gameId: string) {
    const game = this.db
      .prepare(
        "SELECT lobby_id as lobbyId, prize_pool as prizePool, winners, status FROM games WHERE id = ?"
      )
      .get(gameId) as { lobbyId: string; prizePool: number; winners: string; status: GameStatus } | undefined;

    if (!game || (game.status !== "active" && game.status !== "countdown")) {
      return;
    }

    const winnerIds = JSON.parse(game.winners || "[]") as string[];
    const now = nowIso();

    this.db.prepare("UPDATE games SET status = 'completed', ended_at = ? WHERE id = ?").run(now, gameId);

    if (winnerIds.length > 0) {
      const share = Math.floor(game.prizePool / winnerIds.length);
      const bonus = this.db.prepare("UPDATE players SET balance = balance + ?, updated_at = ? WHERE id = ?");
      const tx = this.db.transaction(() => {
        winnerIds.forEach((playerId) => {
          bonus.run(share, now, playerId);
          this.db
            .prepare("INSERT INTO transactions (id, player_id, game_id, delta, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)")
            .run(uuid(), playerId, gameId, share, "payout", now);
          this.pushPlayerUpdate(playerId);
        });
      });
      tx();
    }

    this.clearNumberTimer(gameId, game.lobbyId);
    this.broadcastGame(gameId);
    this.broadcastLobby(game.lobbyId);

    this.scheduleReset(gameId);
  }

  private scheduleReset(gameId: string) {
    const game = this.db
      .prepare("SELECT lobby_id as lobbyId, sequence, call_interval_seconds as callIntervalSeconds FROM games WHERE id = ?")
      .get(gameId) as { lobbyId: string; sequence: number; callIntervalSeconds: number } | undefined;

    if (!game) {
      return;
    }

    const runtime = this.getLobbyRuntime(game.lobbyId).gameRuntimes.get(gameId);
    if (runtime?.numberTimer) {
      clearInterval(runtime.numberTimer);
    }
    if (runtime?.countdownTimer) {
      clearInterval(runtime.countdownTimer);
    }
    this.getLobbyRuntime(game.lobbyId).gameRuntimes.delete(gameId);

    this.db.prepare("UPDATE games SET status = 'resetting' WHERE id = ?").run(gameId);
    this.broadcastGame(gameId);

    setTimeout(() => {
      const tx = this.db.transaction(() => {
        this.db.prepare("DELETE FROM seats WHERE game_id = ?").run(gameId);
        this.db.prepare("DELETE FROM transactions WHERE game_id = ?").run(gameId);
        this.db
          .prepare(
            "UPDATE games SET status = 'waiting', seat_count = 0, prize_pool = 0, countdown_seconds = 0, master_seed = NULL, master_card = NULL, numbers_called = '[]', winners = '[]', started_at = NULL, ended_at = NULL WHERE id = ?"
          )
          .run(gameId);
      });
      tx();
      const runtime: GameRuntime = {
        countdownRemaining: 0,
        nextCallIndex: 0,
        numberSequence: [],
        nextNumberEta: null
      };
      this.getLobbyRuntime(game.lobbyId).gameRuntimes.set(gameId, runtime);
      this.broadcastGame(gameId);
      this.broadcastLobby(game.lobbyId);
    }, 10_000);
  }

  updateCallInterval(gameId: string, seconds: number) {
    const clamped = Math.max(1, Math.min(5, Math.round(seconds)));
    this.db.prepare("UPDATE games SET call_interval_seconds = ? WHERE id = ?").run(clamped, gameId);
    const game = this.db
      .prepare("SELECT lobby_id as lobbyId, status FROM games WHERE id = ?")
      .get(gameId) as { lobbyId: string; status: GameStatus } | undefined;
    if (game && game.status === "active") {
      this.clearNumberTimer(gameId, game.lobbyId);
      this.scheduleNextNumber(gameId);
    }
    this.broadcastGame(gameId);
  }

  listPlayer(playerId: string) {
    const row = this.db
      .prepare("SELECT id, name, balance FROM players WHERE id = ?")
      .get(playerId) as { id: string; name: string; balance: number } | undefined;
    if (!row) {
      return null;
    }
    const seatCountRow = this.db
      .prepare("SELECT COUNT(*) as count FROM seats WHERE player_id = ? AND completed = 0")
      .get(playerId) as { count: number };
    return {
      ...row,
      seatCount: seatCountRow.count
    };
  }
}

let engine: GameEngine | null = null;

export function getGameEngine() {
  if (!engine) {
    engine = new GameEngine();
  }
  return engine;
}
