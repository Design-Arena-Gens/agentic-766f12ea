"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { io, type Socket } from "socket.io-client";
import type { GameDetail, Lobby, PlayerProfile } from "../lib/types";

const PLAYER_STORAGE_KEY = "wildcard-bingo-player";

interface StoredPlayer {
  id: string;
  name: string;
}

const defaultName = () => `Player-${Math.floor(Math.random() * 900 + 100)}`;

export default function Page() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [lobbies, setLobbies] = useState<Lobby[]>([]);
  const [selectedLobbyId, setSelectedLobbyId] = useState<string | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [gameDetails, setGameDetails] = useState<Record<string, GameDetail>>({});
  const [player, setPlayer] = useState<PlayerProfile | null>(null);
  const [storedPlayer, setStoredPlayer] = useState<StoredPlayer | null>(null);
  const [nameInput, setNameInput] = useState<string>("");
  const [joiningSeat, setJoiningSeat] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const isAdmin = useMemo(() => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.get("admin") === "1";
  }, []);

  useEffect(() => {
    const stored = typeof window !== "undefined" ? window.localStorage.getItem(PLAYER_STORAGE_KEY) : null;
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as StoredPlayer;
        setStoredPlayer(parsed);
        setNameInput(parsed.name);
      } catch (err) {
        console.error(err);
      }
    } else {
      const generated = defaultName();
      setNameInput(generated);
    }
  }, []);

  const bootstrapPlayer = useCallback(
    async (name: string) => {
      const response = await fetch("/api/player", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: storedPlayer?.id ?? null, name })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? "Unable to create player");
      }
      const newStored: StoredPlayer = { id: data.player.id, name: data.player.name };
      setStoredPlayer(newStored);
      setPlayer(data.player);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(newStored));
      }
      return data.player as PlayerProfile;
    },
    [storedPlayer?.id]
  );

  useEffect(() => {
    if (!storedPlayer?.name) {
      setLoading(false);
      return;
    }

    bootstrapPlayer(storedPlayer.name)
      .catch((err) => {
        console.error(err);
        setError(err.message);
      })
      .finally(() => setLoading(false));
  }, [bootstrapPlayer, storedPlayer?.name]);

  useEffect(() => {
    const s = io({ path: "/api/socket" });
    setSocket(s);

    return () => {
      s.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!socket) return;

    const handleInit = (payload: Lobby[]) => {
      setLobbies(payload);
      if (!selectedLobbyId && payload.length > 0) {
        setSelectedLobbyId(payload[0].id);
      }
    };

    const handleLobbyUpdate = ({ lobbyId, payload }: { lobbyId: string; payload: Lobby | null }) => {
      setLobbies((prev) => {
        const map = new Map(prev.map((entry) => [entry.id, entry] as const));
        if (payload) {
          map.set(lobbyId, payload as Lobby);
        }
        return Array.from(map.values()).sort((a, b) => a.entryFee - b.entryFee);
      });
    };

    const handleLobbiesRefresh = (payload: Lobby[]) => {
      setLobbies(payload);
    };

    const handleGameUpdate = ({ gameId, payload }: { gameId: string; payload: GameDetail | null }) => {
      if (!payload) return;
      setGameDetails((prev) => ({ ...prev, [gameId]: payload }));
    };

    const handlePlayerUpdate = (profile: PlayerProfile) => {
      setPlayer(profile);
    };

    socket.on("lobbies:init", handleInit);
    socket.on("lobby:update", handleLobbyUpdate);
    socket.on("lobbies:refresh", handleLobbiesRefresh);
    socket.on("game:update", handleGameUpdate);
    socket.on("player:update", handlePlayerUpdate);

    if (storedPlayer?.id) {
      socket.emit("player:fetch", { playerId: storedPlayer.id });
    }

    return () => {
      socket.off("lobbies:init", handleInit);
      socket.off("lobby:update", handleLobbyUpdate);
      socket.off("lobbies:refresh", handleLobbiesRefresh);
      socket.off("game:update", handleGameUpdate);
      socket.off("player:update", handlePlayerUpdate);
    };
  }, [socket, selectedLobbyId, storedPlayer?.id]);

  useEffect(() => {
    if (!socket || !selectedLobbyId) return;
    socket.emit("lobby:join", { lobbyId: selectedLobbyId });
  }, [socket, selectedLobbyId]);

  useEffect(() => {
    if (!socket || !selectedGameId) return;
    socket.emit("game:join", { gameId: selectedGameId });
    (async () => {
      try {
        const response = await fetch(`/api/games/${selectedGameId}`);
        if (!response.ok) return;
        const data = await response.json();
        setGameDetails((prev) => ({ ...prev, [selectedGameId]: data.game as GameDetail }));
      } catch (err) {
        console.error(err);
      }
    })();
  }, [socket, selectedGameId]);

  const selectedLobby = useMemo(() => lobbies.find((lobby) => lobby.id === selectedLobbyId) ?? null, [lobbies, selectedLobbyId]);
  const selectedGame = useMemo(() => (selectedGameId ? gameDetails[selectedGameId] ?? null : null), [gameDetails, selectedGameId]);

  useEffect(() => {
    if (!selectedLobby) return;
    if (!selectedGameId || !selectedLobby.games.some((game) => game.id === selectedGameId)) {
      const fallback = selectedLobby.games[0];
      setSelectedGameId(fallback ? fallback.id : null);
    }
  }, [selectedLobby, selectedGameId]);

  const handleRegister = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      try {
        setLoading(true);
        const profile = await bootstrapPlayer(nameInput.trim() || defaultName());
        setError(null);
        if (socket) {
          socket.emit("player:fetch", { playerId: profile.id });
        }
      } catch (err: any) {
        setError(err.message ?? "Unable to register");
      } finally {
        setLoading(false);
      }
    },
    [bootstrapPlayer, nameInput, socket]
  );

  const requestSeat = useCallback(
    async (seatNumber: number) => {
      if (!player || !selectedLobby || !selectedGameId) return;
      setJoiningSeat(seatNumber);
      setError(null);
      try {
        const response = await fetch("/api/seat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            playerId: player.id,
            playerName: player.name,
            lobbyId: selectedLobby.id,
            gameId: selectedGameId,
            seatNumber
          })
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error ?? "Unable to join seat");
        }
        if (socket) {
          socket.emit("player:fetch", { playerId: player.id });
        }
      } catch (err: any) {
        setError(err.message ?? "Unable to join seat");
      } finally {
        setJoiningSeat(null);
      }
    },
    [player, selectedLobby, selectedGameId, socket]
  );

  const startGame = useCallback(async () => {
    if (!selectedGameId) return;
    await fetch("/api/admin/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: selectedGameId })
    });
  }, [selectedGameId]);

  const adjustInterval = useCallback(
    async (seconds: number) => {
      if (!selectedGameId) return;
      await fetch("/api/admin/interval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: selectedGameId, seconds })
      });
    },
    [selectedGameId]
  );

  const formatCurrency = (value: number) => `$${(value / 100).toFixed(2)}`;

  const playerSeatNumber = useMemo(() => {
    if (!player || !selectedGame) return null;
    return selectedGame.seats.find((seat) => seat.playerId === player.id)?.seatNumber ?? null;
  }, [player, selectedGame]);

  const renderSeatButton = (seatNumber: number) => {
    const seat = selectedGame?.seats.find((s) => s.seatNumber === seatNumber);
    const isMine = seat && seat.playerId === player?.id;
    return (
      <button
        key={seatNumber}
        onClick={() => !seat && requestSeat(seatNumber)}
        disabled={!!seat || joiningSeat === seatNumber || !player || selectedGame?.status === "active" || selectedGame?.status === "completed"}
        className={clsx("seat", {
          taken: !!seat,
          mine: isMine
        })}
      >
        <span className="number">{seatNumber}</span>
        <span className="label">{seat ? seat.playerName : "Available"}</span>
      </button>
    );
  };

  return (
    <div className="page">
      <header className="header">
        <h1>WildCard Bingo</h1>
        {player ? (
          <div className="player-chip">
            <span>{player.name}</span>
            <strong>{formatCurrency(player.balance)}</strong>
          </div>
        ) : (
          <form onSubmit={handleRegister} className="register-form">
            <input value={nameInput} onChange={(event) => setNameInput(event.target.value)} placeholder="Enter name" />
            <button type="submit" disabled={loading}>
              Save
            </button>
          </form>
        )}
      </header>

      {error && <div className="error">{error}</div>}

      <main className="main">
        <aside className="sidebar">
          <h2>Lobbies</h2>
          <div className="lobby-list">
            {lobbies.map((lobby) => (
              <button
                key={lobby.id}
                className={clsx("lobby", { active: lobby.id === selectedLobbyId })}
                onClick={() => {
                  setSelectedLobbyId(lobby.id);
                  const firstGame = lobby.games[0];
                  if (firstGame) {
                    setSelectedGameId(firstGame.id);
                  }
                }}
              >
                <div className="lobby-header">
                  <span>{lobby.name}</span>
                  <span>{formatCurrency(lobby.entryFee)}</span>
                </div>
                <div className="lobby-description">{lobby.games.length} games · Entry {formatCurrency(lobby.entryFee)}</div>
              </button>
            ))}
          </div>
        </aside>

        <section className="content">
          {selectedLobby ? (
            <>
              <div className="games-row">
                {selectedLobby.games.map((game) => (
                  <button
                    key={game.id}
                    className={clsx("game-card", { active: game.id === selectedGameId })}
                    onClick={() => setSelectedGameId(game.id)}
                  >
                    <div className="card-header">
                      <span>Game #{game.sequence}</span>
                      <span>{game.status.toUpperCase()}</span>
                    </div>
                    <div className="card-body">
                      <div>{game.seatCount}/{15} seats</div>
                      <div>Prize: {formatCurrency(game.prizePool)}</div>
                      {game.status === "countdown" && <div>Starts in {game.countdownSeconds}s</div>}
                    </div>
                  </button>
                ))}
              </div>

              {selectedGame ? (
                <div className="game-detail">
                  <div className="top-row">
                    <div>
                      <h3>Seat Selection</h3>
                      <div className="seats-grid">{Array.from({ length: 15 }, (_, idx) => renderSeatButton(idx + 1))}</div>
                    </div>
                    <div className="numbers">
                      <h3>Numbers Called ({selectedGame.numbersCalled.length})</h3>
                      <div className="numbers-grid">
                        {selectedGame.numbersCalled.map((num) => (
                          <span key={num}>{num}</span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="card-display">
                    <h3>Master Card</h3>
                    <div className="card-grid">
                      {selectedGame.masterCard.map((row, rowIndex) => (
                        <div key={rowIndex} className={clsx("card-row", { highlight: playerSeatNumber === rowIndex + 1 })}>
                          {row.map((value, colIndex) => {
                            const called = selectedGame.numbersCalled.includes(value ?? -1);
                            return (
                              <span key={colIndex} className={clsx({ called })}>
                                {value ?? "--"}
                              </span>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="meta-row">
                    <div>Status: <strong>{selectedGame.status.toUpperCase()}</strong></div>
                    <div>Players: <strong>{selectedGame.seatCount}</strong></div>
                    <div>Prize Pool: <strong>{formatCurrency(selectedGame.prizePool)}</strong></div>
                    <div>Call Interval: <strong>{selectedGame.callIntervalSeconds}s</strong></div>
                    {selectedGame.nextNumberEta && <div>Next Number ETA: <strong>{Math.max(0, Math.ceil((selectedGame.nextNumberEta - Date.now()) / 1000))}s</strong></div>}
                    {selectedGame.winners.length > 0 && <div>Winners: {selectedGame.winners.join(", ")}</div>}
                  </div>

                  {isAdmin && (
                    <div className="admin">
                      <button onClick={startGame}>Force Start</button>
                      <button onClick={() => adjustInterval(1)}>1s</button>
                      <button onClick={() => adjustInterval(3)}>3s</button>
                      <button onClick={() => adjustInterval(5)}>5s</button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="empty">Select a game</div>
              )}
            </>
          ) : (
            <div className="empty">No lobbies available</div>
          )}
        </section>
      </main>
    </div>
  );
}
