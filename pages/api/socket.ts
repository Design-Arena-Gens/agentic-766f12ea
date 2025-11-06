import type { NextApiRequest } from "next";
import type { NextApiResponse } from "next";
import { Server as IOServer } from "socket.io";
import { getGameEngine } from "../../server/gameEngine";
import type { Server as HttpServer } from "http";

export const config = {
  api: {
    bodyParser: false
  }
};

type SocketServer = HttpServer & {
  io?: IOServer;
};

type NextApiResponseServerIO = NextApiResponse & {
  socket: NextApiResponse["socket"] & {
    server: SocketServer;
  };
};

export default function handler(req: NextApiRequest, res: NextApiResponseServerIO) {
  if (!res.socket.server.io) {
    const io = new IOServer(res.socket.server, {
      path: "/api/socket",
      addTrailingSlash: false,
      cors: {
        origin: "*"
      }
    });

    const engine = getGameEngine();
    engine.attachIo(io);

    io.on("connection", (socket) => {
      socket.emit("lobbies:init", engine.getLobbies());

      socket.on("lobby:join", ({ lobbyId }: { lobbyId: string }) => {
        socket.join(lobbyId);
        socket.emit("lobby:update", { lobbyId, payload: engine.getLobbyById(lobbyId) });
      });

      socket.on("lobby:leave", ({ lobbyId }: { lobbyId: string }) => {
        socket.leave(lobbyId);
      });

      socket.on("game:join", ({ gameId }: { gameId: string }) => {
        socket.join(gameId);
        socket.emit("game:update", { gameId, payload: engine.getGame(gameId) });
      });

      socket.on("game:leave", ({ gameId }: { gameId: string }) => {
        socket.leave(gameId);
      });

      socket.on("player:fetch", ({ playerId }: { playerId: string }) => {
        const profile = engine.listPlayer(playerId);
        if (profile) {
          socket.join(`player:${playerId}`);
          io.to(`player:${playerId}`).emit("player:update", profile);
        }
      });
    });

    res.socket.server.io = io;
  }

  res.end();
}
