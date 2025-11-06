import type { NextApiRequest, NextApiResponse } from "next";
import { getGameEngine } from "../../../server/gameEngine";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const engine = getGameEngine();
  const lobbies = engine.getLobbies();
  res.status(200).json({ lobbies });
}
