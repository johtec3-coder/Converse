import "dotenv/config";
import { createApp } from "./backend/app.js";

const port = Number(process.env.PORT || 3001);
const host = process.env.HOST?.trim() || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const app = createApp();
await app.locals.database.checkConnection();
const server = app.listen(port, host, () => {
  console.log(`Converse API listening on http://localhost:${port}`);
  if (!process.env.GROQ_API_KEY?.trim()) {
    console.warn("AI chat is disabled: set GROQ_API_KEY in .env and restart the API.");
  } else {
    console.log(`AI model: ${process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b"}`);
  }
});

function shutDown() {
  server.close(() => {
    app.locals.database.close()
      .then(() => process.exit(0))
      .catch((error) => {
        console.error("Database shutdown failed:", error);
        process.exitCode = 1;
      });
  });
}

process.on("SIGINT", shutDown);
process.on("SIGTERM", shutDown);
