import express from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

// --- Spotify types ---

interface SpotifyTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

interface SpotifyTrack {
  name: string;
  artists: Array<{ name: string }>;
  external_urls: { spotify: string };
}

interface SpotifySearchResponse {
  tracks: {
    items: SpotifyTrack[];
  };
}

// --- Spotify helpers ---

async function getSpotifyToken(): Promise<string> {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error(
      "SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET environment variables must be set."
    );
  }

  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString(
    "base64"
  );

  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Spotify auth failed (${response.status}): ${body}`
    );
  }

  const data = (await response.json()) as SpotifyTokenResponse;
  return data.access_token;
}

async function searchTopTrack(
  query: string
): Promise<{ name: string; artist: string; url: string }> {
  const token = await getSpotifyToken();

  const params = new URLSearchParams({ q: query, type: "track", limit: "1" });
  const response = await fetch(
    `https://api.spotify.com/v1/search?${params.toString()}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Spotify search failed (${response.status}): ${body}`
    );
  }

  const data = (await response.json()) as SpotifySearchResponse;
  const items = data.tracks.items;

  if (items.length === 0) {
    throw new Error(`No tracks found for query: "${query}"`);
  }

  const track = items[0];
  return {
    name: track.name,
    artist: track.artists.map((a) => a.name).join(", "),
    url: track.external_urls.spotify,
  };
}

// --- MCP server factory ---

function createMcpServer(): Server {
  const server = new Server(
    { name: "spotify-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "search_spotify",
        description:
          "Search Spotify for a track and return the top result's name, artist(s), and external URL.",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description:
                "Search query (e.g. track name, artist, or both like 'Bohemian Rhapsody Queen')",
            },
          },
          required: ["query"],
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    if (name !== "search_spotify") {
      throw new Error(`Unknown tool: ${name}`);
    }

    const { query } = args as { query: string };

    if (!query || typeof query !== "string") {
      throw new Error("The 'query' argument is required and must be a string.");
    }

    const track = await searchTopTrack(query);

    return {
      content: [
        {
          type: "text",
          text: [
            `Track:  ${track.name}`,
            `Artist: ${track.artist}`,
            `URL:    ${track.url}`,
          ].join("\n"),
        },
      ],
    };
  });

  return server;
}

// --- HTTP server ---

const app = express();
app.use(express.json());

app.post("/mcp", async (req, res) => {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless mode — safe for serverless hosts
  });
  const server = createMcpServer();
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.error(`Spotify MCP server listening on port ${PORT}`);
});
