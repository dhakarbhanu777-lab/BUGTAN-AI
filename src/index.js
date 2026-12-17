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

  const contentType = providerResponse.headers.get("content-type") || "unknown";
  let providerText;

  try {
    providerText = await providerResponse.text();
  } catch {
    return json({ error: "Could not read AI provider response" }, 502);
  }

  let data;
  try {
    data = JSON.parse(providerText);
  } catch {
    console.error(
      "OpenRouter returned a non-JSON success response:",
      "HTTP", providerResponse.status,
      "content-type", contentType,
      "body-length", providerText.length
    );
    return json({
      error: "OpenRouter returned a non-JSON response. Please retry; if it continues, check the OpenRouter activity log.",
      providerStatus: providerResponse.status,
      providerContentType: contentType
    }, 502);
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

  if (!env.AI) {
    return json({
      error: "Cloudflare Workers AI binding is missing. Check wrangler.jsonc and deploy again."
    }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Request body must be valid JSON" }, 400);
  }

  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return json({ error: "Please describe the image you want to make." }, 400);
  }
  if (prompt.length > 2048) {
    return json({ error: "Image prompt is too long (maximum 2048 characters)." }, 400);
  }

  const stylePrompts = {
    realistic: "Photorealistic image, natural lighting, realistic textures and details.",
    anime: "Japanese anime illustration, expressive linework, rich colors, polished anime art.",
    "3d": "High-quality 3D render, detailed materials, cinematic lighting, polished 3D illustration.",
    watercolor: "Traditional watercolor painting, soft pigment washes, visible paper texture, artistic brushwork.",
    cyberpunk: "Cyberpunk futuristic art, atmospheric neon lights, vivid blue and magenta glow, cinematic night mood.",
    pixel: "Detailed pixel art, crisp pixel clusters, retro game aesthetic, carefully limited color palette.",
    digital: "High-quality digital illustration, clean composition, detailed professional concept art."
  };

  const chosenStyle = typeof body.style === "string" && stylePrompts[body.style]
    ? body.style
    : "realistic";
  const styledPrompt = `${prompt}\n\nArt direction: ${stylePrompts[chosenStyle]}`;

  try {
    const result = await env.AI.run(
      "@cf/black-forest-labs/flux-1-schnell",
      {
        prompt: styledPrompt,
        steps: 4
      }
    );

    if (!result || typeof result.image !== "string" || !result.image) {
      return json({ error: "The image model returned no image. Please try another prompt." }, 502);
    }

    return json({
      image: `data:image/jpeg;charset=utf-8;base64,${result.image}`,
      style: chosenStyle
    });
  } catch (error) {
    console.error("Workers AI image generation failed:", error?.name || "Error");
    return json({
      error: "Image generation is temporarily unavailable. The free daily AI allowance may be used up; try again after it resets."
    }, 503);
  }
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
