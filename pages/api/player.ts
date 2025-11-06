import type { NextApiRequest, NextApiResponse } from "next";
import { getGameEngine } from "../../server/gameEngine";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const engine = getGameEngine();

  if (req.method === "POST") {
    const { playerId = null, name } = req.body ?? {};
    if (!name || typeof name !== "string") {
      res.status(400).json({ error: "Name required" });
      return;
    }

    const player = await engine.ensurePlayer(playerId, name.trim());
    res.status(200).json({ player });
    return;
  }

  if (req.method === "GET") {
    const { id } = req.query;
    if (!id || typeof id !== "string") {
      res.status(400).json({ error: "Player id required" });
      return;
    }

    const player = engine.listPlayer(id);
    if (!player) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    res.status(200).json({ player });
    return;
  }

  res.status(405).json({ error: "Method Not Allowed" });
}
