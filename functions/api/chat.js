export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "POST") {
    return Response.json(
      { error: "Only POST allowed" },
      { status: 405 }
    );
  }

  if (!env.OPENROUTER_API_KEY) {
    return Response.json(
      { error: "API key not configured" },
      { status: 500 }
    );
  }

  try {
    const body = await request.json();
    const message = body.message;

    if (typeof message !== "string" || !message.trim()) {
      return Response.json(
        { error: "Message is required" },
        { status: 400 }
      );
    }

    if (message.length > 4000) {
      return Response.json(
        { error: "Message too long" },
        { status: 400 }
      );
    }

    const result = await fetch(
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
              content: "You are BUGTAN AI, a helpful assistant. Reply in the user's language."
            },
            { role: "user", content: message }
          ]
        })
      }
    );

    const data = await result.json();

    if (!result.ok) {
      return Response.json(
        { error: "AI service error" },
        { status: 502 }
      );
    }

    const reply = data.choices?.[0]?.message?.content;

    if (!reply) {
      return Response.json(
        { error: "No AI response" },
        { status: 502 }
      );
    }

    return Response.json({ reply });

  } catch {
    return Response.json(
      { error: "Server error" },
      { status: 500 }
    );
  }
}
