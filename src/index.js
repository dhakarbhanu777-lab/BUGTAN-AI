BUGTAN-AI/
│
├── wrangler.jsonc
├── src/
│   └── index.js
├── public/
│   ├── index.html
│   └── sitemap.xml
└── functions/
    └── api/
        └── chat.js


function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "no-store"
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // AI Chat API
    if (url.pathname === "/api/chat") {
      if (request.method !== "POST") {
        return json({ error: "Only POST allowed" }, 405);
      }

      if (!env.OPENROUTER_API_KEY) {
        return json({ error: "API key not configured" }, 500);
      }

      try {
        const body = await request.json();
        let messages;

        if (Array.isArray(body.messages)) {
          if (
            body.messages.length === 0 ||
            body.messages.length > 20
          ) {
            return json({ error: "Invalid message count" }, 400);
          }

          messages = [];

          for (const item of body.messages) {
            if (
              !item ||
              !["user", "assistant"].includes(item.role) ||
              typeof item.content !== "string" ||
              !item.content.trim()
            ) {
              return json({ error: "Invalid messages" }, 400);
            }

            const limit = item.role === "user" ? 4000 : 12000;

            if (item.content.length > limit) {
              return json({ error: "Message too long" }, 400);
            }

            messages.push({
              role: item.role,
              content: item.content.trim()
            });
          }

        } else if (
          typeof body.message === "string" &&
          body.message.trim()
        ) {
          if (body.message.length > 4000) {
            return json({ error: "Message too long" }, 400);
          }

          messages = [{
            role: "user",
            content: body.message.trim()
          }];
        } else {
          return json({ error: "Message is required" }, 400);
        }

        let response;

        try {
          response = await fetch(
            "https://openrouter.ai/api/v1/chat/completions",
            {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${env.OPENROUTER_API_KEY}`,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                model: "openrouter/free",
                messages: [
                  {
                    role: "system",
                    content:
                      "You are BUGTAN AI, a helpful and intelligent assistant. Reply in the user's language. Be clear, friendly and accurate."
                  },
                  ...messages
                ]
              }),
              signal: AbortSignal.timeout(30000)
            }
          );
        } catch {
          return json({ error: "AI provider connection failed" }, 502);
        }

        if (!response.ok) {
          return json({
            error: "AI provider error",
            status: response.status
          }, 502);
        }

        let data;

        try {
          data = await response.json();
        } catch {
          return json({ error: "Invalid AI response" }, 502);
        }

        const reply = data.choices?.[0]?.message?.content;

        if (typeof reply !== "string" || !reply.trim()) {
          return json({ error: "No AI response received" }, 502);
        }

        return json({ reply: reply.trim() });

      } catch (error) {
        return json({ error: "Invalid request or server error" }, 400);
      }
    }

    // Unknown API route
    if (url.pathname.startsWith("/api/")) {
      return json({ error: "API route not found" }, 404);
    }

    // Serve website files
    return env.ASSETS.fetch(request);
  }
};
