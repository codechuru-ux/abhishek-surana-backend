import express from "express";
import helmet from "helmet";
import cors from "cors";
import morgan from "morgan";

import { env } from "./config/env.js";
import { trustedProxies } from "./config/proxy.js";
import { globalLimiter } from "./middlewares/rateLimiter.middleware.js";
import routes from "./routes/index.js";
import { notFoundHandler, errorHandler } from "./middlewares/error.middleware.js";

const app = express();

app.set("trust proxy", trustedProxies);
// Flat query strings only: no objects such as ?status[$ne]=x.
app.set("query parser", "simple");

/* =========================================================
   SECURITY
========================================================= */

app.use(helmet());

/* =========================================================
   CORS
========================================================= */

app.use(
  cors({
    origin: env.FRONTEND_ORIGINS,
    // The admin session is an HttpOnly cookie, so allowed origins may send credentials.
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Requested-With"],
  })
);

/* =========================================================
   RATE LIMITING
========================================================= */

app.use(globalLimiter);

/* =========================================================
   BODY PARSERS
========================================================= */

// JSON only: a plain HTML form on another site cannot send it.
app.use(express.json({ limit: "1mb" }));

/* =========================================================
   REQUEST LOGGER
========================================================= */

if (env.NODE_ENV !== "test") {
  app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));
}

/* =========================================================
   API ROUTES
========================================================= */

app.use("/api", routes);

/* =========================================================
   404 HANDLER
========================================================= */

app.use(notFoundHandler);

/* =========================================================
   GLOBAL ERROR HANDLER
========================================================= */

app.use(errorHandler);

export default app;
