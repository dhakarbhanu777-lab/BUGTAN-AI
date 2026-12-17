function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "no-store"
    }
  });
}

function validateMessages(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Invalid request body" };
  }

  let messages;

  if (Array.isArray(body.messages)) {
    if (body.messages.length === 0 || body.messages.length > 20) {
      return { error: "Send between 1 and 20 messages" };
    }
    messages = body.messages;
  } else if (typeof body.message === "string" && body.message.trim()) {
    messages = [{ role: "user", content: body.message }];
  } else {
    return { error: "Message is required" };
  }

  const cleaned = [];
  let totalLength = 0;

  for (const item of messages) {
    if (
      !item ||
      !["user", "assistant"].includes(item.role) ||
      typeof item.content !== "string" ||
      !item.content.trim()
    ) {
      return { error: "Invalid chat messages" };
    }

    const content = item.content.trim();
    const limit = item.role === "user" ? 4000 : 12000;

    if (content.length > limit) {
      return { error: "A chat message is too long" };
    }

    totalLength += content.length;
    cleaned.push({ role: item.role, content });
  }

  if (totalLength > 40000) {
    return { error: "Chat history is too large" };
  }

  return { messages: cleaned };
}

async function handleChat(request, env) {
  if (request.method !== "POST") {
    return json({ error: "Only POST allowed" }, 405);
  }

  if (!env.OPENROUTER_API_KEY) {
    return json({ error: "API key not configured" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Request body must be valid JSON" }, 400);
  }

  const checked = validateMessages(body);
  if (checked.error) {
    return json({ error: checked.error }, 400);
  }

  let providerResponse;
  try {
    providerResponse = await fetch(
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
                "You are BUGTAN AI, a helpful and intelligent assistant. Reply in the user's language. Be clear, friendly, and accurate."
            },
            ...checked.messages
          ]
        }),
        signal: AbortSignal.timeout(30000)
      }
    );
  } catch (error) {
    console.error("OpenRouter chat connection failed:", error?.name || "Error");
    return json({ error: "AI provider connection failed. Please try again." }, 502);
  }

  if (!providerResponse.ok) {
    console.error("OpenRouter chat returned HTTP", providerResponse.status);
    return json(
      {
        error: "AI provider error",
        status: providerResponse.status
      },
      502
    );
  }

  let data;
  try {
    data = await providerResponse.json();
  } catch {
    return json({ error: "AI provider returned invalid JSON" }, 502);
  }

  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== "string" || !reply.trim()) {
    return json({ error: "No AI response received" }, 502);
  }

  return json({ reply: reply.trim() });
}

async function handleImage(request, env) {
  if (request.method !== "POST") {
    return json({ error: "Only POST allowed" }, 405);
  }

  if (!env.OPENROUTER_API_KEY) {
    return json({ error: "API key not configured" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Request body must be valid JSON" }, 400);
  }

  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return json({ error: "Image prompt is required" }, 400);
  }
  if (prompt.length > 2500) {
    return json({ error: "Image prompt is too long (max 2500 characters)" }, 400);
  }

  const allowedRatios = new Set(["1:1", "3:2", "2:3", "16:9", "9:16"]);
  const aspectRatio = allowedRatios.has(body.aspect_ratio) ? body.aspect_ratio : "1:1";
  const model = env.OPENROUTER_IMAGE_MODEL || "google/gemini-3.1-flash-lite-image";

  let providerResponse;
  try {
    providerResponse = await fetch("https://openrouter.ai/api/v1/images", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        prompt,
        aspect_ratio: aspectRatio,
        n: 1,
        response_format: "url"
      }),
      signal: AbortSignal.timeout(90000)
    });
  } catch (error) {
    console.error("OpenRouter image connection failed:", error?.name || "Error");
    return json({ error: "Image service connection failed. Please try again." }, 502);
  }

  if (!providerResponse.ok) {
    const status = providerResponse.status;
    console.error("OpenRouter image returned HTTP", status);
    if (status === 402) {
      return json({
        error: "Image generation needs available OpenRouter credits. Check the account balance before trying again.",
        status
      }, 402);
    }
    if (status === 401) {
      return json({ error: "OpenRouter API key is invalid or not authorized.", status }, 502);
    }
    return json({ error: "Image provider error", status }, 502);
  }

  let data;
  try {
    data = await providerResponse.json();
  } catch {
    return json({ error: "Image provider returned invalid JSON" }, 502);
  }

  const firstImage = data?.data?.[0];
  if (!firstImage) {
    return json({ error: "Image provider returned no image" }, 502);
  }

  if (typeof firstImage.url === "string" && firstImage.url.startsWith("https://")) {
    return json({
      image: firstImage.url,
      mediaType: firstImage.media_type || "image/png",
      cost: data?.usage?.cost ?? null
    });
  }

  if (typeof firstImage.b64_json === "string" && firstImage.b64_json.length > 0) {
    const mediaType = firstImage.media_type || "image/png";
    return json({
      image: `data:${mediaType};base64,${firstImage.b64_json}`,
      mediaType,
      cost: data?.usage?.cost ?? null
    });
  }

  return json({ error: "Image provider response did not contain image data" }, 502);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/chat") {
      return handleChat(request, env);
    }

    if (url.pathname === "/api/image") {
      return handleImage(request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "API route not found" }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
