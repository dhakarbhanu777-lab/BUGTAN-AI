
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
    let body;

    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON" },
        { status: 400 }
      );
    }

    let messages = [];

    if (Array.isArray(body.messages)) {
      if (body.messages.length > 20) {
        return Response.json(
          { error: "Too many messages" },
          { status: 400 }
        );
      }

      messages = body.messages.map(item => {
        if (
          !item ||
          !["user", "assistant"].includes(item.role) ||
          typeof item.content !== "string" ||
          !item.content.trim() ||
          item.content.length > 4000
        ) {
          throw new Error("INVALID_MESSAGES");
        }

        return {
          role: item.role,
          content: item.content.trim()
        };
      });

    } else if (
      typeof body.message === "string" &&
      body.message.trim()
    ) {
      messages = [{
        role: "user",
        content: body.message.trim()
      }];
    } else {
      return Response.json(
        { error: "Message is required" },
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
              content:
                "You are BUGTAN AI, an intelligent and helpful AI assistant. Reply in the user's language. Be accurate, friendly and clear."
            },
            ...messages
          ]
        }),
        signal: AbortSignal.timeout(30000)
      }
    );

    if (!result.ok) {
  const errorText = await result.text();

  console.error("OpenRouter Error:", result.status, errorText);

  return Response.json(
    {
      error: "OpenRouter Error",
      status: result.status
    },
    { status: 502 }
  );
}

    const data = await result.json();

    const reply =
      data.choices?.[0]?.message?.content;

    if (
      typeof reply !== "string" ||
      !reply.trim()
    ) {
      return Response.json(
        { error: "No AI response received" },
        { status: 502 }
      );
    }

    return Response.json({
      reply: reply.trim()
    });

  } catch (error) {
    if (error.message === "INVALID_MESSAGES") {
      return Response.json(
        { error: "Invalid chat messages" },
        { status: 400 }
      );
    }

    return Response.json(
      { error: "Server error or request timeout" },
      { status: 500 }
    );
  }
}
