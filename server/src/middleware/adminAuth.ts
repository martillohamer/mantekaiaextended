import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { getUnifiedApiKey, authenticateApiKey } from "../db/index.js";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function adminAuth(req: Request, res: Response, next: NextFunction): void {
  // Endpoints públicos de monitoreo
  if (req.path === "/ping" || req.path === "/health" || req.path === "/health/flight-recorder") {
    next();
    return;
  }

  const rawAuth =
    (typeof req.headers["x-admin-key"] === "string" ? req.headers["x-admin-key"] : undefined) ??
    req.headers.authorization?.replace(/^Bearer\s+/i, "");
  const token = rawAuth?.trim();

  if (token) {
    const unifiedKey = getUnifiedApiKey();
    if ((unifiedKey && safeEqual(token, unifiedKey)) || authenticateApiKey(token)) {
      next();
      return;
    }
    res.status(401).json({
      error: { message: "Invalid admin or client API key", type: "authentication_error" },
    });
    return;
  }

  // Permitir llamadas same-origin desde la SPA local (excepto lectura/rotación de clave maestra)
  const isSensitiveKeyRoute = req.path.startsWith("/settings/api-key");
  const secFetchSite = req.headers["sec-fetch-site"];
  const referer = req.headers.referer;
  const host = req.headers.host;
  const isSameOriginBrowser =
    secFetchSite === "same-origin" ||
    (typeof referer === "string" && typeof host === "string" && referer.includes(host));

  if (!isSensitiveKeyRoute && isSameOriginBrowser) {
    next();
    return;
  }

  res.status(401).json({
    error: {
      message: "Authentication required for /api/* (provide Authorization: Bearer <key> or X-Admin-Key)",
      type: "authentication_error",
    },
  });
}
