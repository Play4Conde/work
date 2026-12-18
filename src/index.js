const DEFAULT_M3U_URL = "https://raw.githubusercontent.com/Play4Conde/Tula-IPTV.m3u/refs/heads/main/Playlink1.m3u";
const SESSION_TTL_SECONDS = 300; // 5 minutos de ventana activa por IP

const USERS = {
  "Tulaiptv1": {
    password: "310500",
    maxConnections: 1,
    expDate: null,
    active: false,
    m3uUrl: "https://raw.githubusercontent.com/Play4Conde/Tula-IPTV.m3u/refs/heads/main/Playlink2.m3u"
  },
  "Play4Conde": {
    password: "Admin310500",
    maxConnections: 1,
    expDate: null,
    active: true
  },
  "Zenith": {
    password: "Morrasconrifle123",
    maxConnections: 1,
    expDate: null,
    active: true
  }
};

function validateUser(username, password) {
  const user = USERS[username];
  if (!user || user.password !== password) {
    return { valid: false, reason: "Invalid" };
  }
  if (user.active === false) {
    return { valid: false, reason: "Disabled" };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (user.expDate && nowSec > Number(user.expDate)) {
    return { valid: false, reason: "Expired" };
  }
  return { valid: true, user };
}

function getUserM3UUrl(user) {
  return (user && user.m3uUrl && String(user.m3uUrl).trim())
    ? String(user.m3uUrl).trim()
    : DEFAULT_M3U_URL;
}

async function checkAndRegisterConnection(env, username, maxConn, ip) {
  if (!env || !env.SESSIONS_KV) {
    return { allowed: true, activeCount: 0 };
  }

  const limit = Math.max(1, Number(maxConn) || 1);
  const prefix = `conn:${username}:`;
  const list = await env.SESSIONS_KV.list({ prefix });
  const activeIps = new Set(list.keys.map((k) => k.name.slice(prefix.length)));

  if (!activeIps.has(ip) && activeIps.size >= limit) {
    return { allowed: false, activeCount: activeIps.size };
  }

  await env.SESSIONS_KV.put(`${prefix}${ip}`, String(Date.now()), {
    expirationTtl: SESSION_TTL_SECONDS
  });

  activeIps.add(ip);
  return { allowed: true, activeCount: activeIps.size };
}

function parseM3U(m3uText) {
  const lines = m3uText.split(/\r?\n/);
  const categoriesMap = new Map();
  const streams = [];

  let currentExtInf = null;
  let streamId = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      currentExtInf = line;
    } else if (!line.startsWith("#") && currentExtInf) {
      const groupMatch = currentExtInf.match(/group-title="([^"]*)"/i);
      const logoMatch = currentExtInf.match(/tvg-logo="([^"]*)"/i);
      const commaIdx = currentExtInf.lastIndexOf(",");
      const name = commaIdx !== -1 ? currentExtInf.slice(commaIdx + 1).trim() : `Canal ${streamId}`;
      const categoryName = (groupMatch && groupMatch[1].trim()) ? groupMatch[1].trim() : "General";
      const icon = logoMatch ? logoMatch[1].trim() : "";

      if (!categoriesMap.has(categoryName)) {
        categoriesMap.set(categoryName, String(categoriesMap.size + 1));
      }
      const categoryId = categoriesMap.get(categoryName);

      streams.push({
        num: streamId,
        name,
        stream_type: "live",
        stream_id: streamId,
        stream_icon: icon,
        epg_channel_id: null,
        added: "1700000000",
        category_id: categoryId,
        custom_sid: "",
        tv_archive: 0,
        direct_source: line,
        tv_archive_duration: 0
      });

      streamId++;
      currentExtInf = null;
    }
  }

  const categories = Array.from(categoriesMap.entries()).map(([category_name, category_id]) => ({
    category_id,
    category_name,
    parent_id: 0
  }));

  return { categories, streams };
}

function findStreamById(streams, rawIdWithExt) {
  const cleanId = String(rawIdWithExt || "").replace(/\.(m3u8|ts|mp4|mkv)$/i, "");
  const numericId = Number(cleanId);
  return streams.find((s) => s.stream_id === numericId || String(s.stream_id) === cleanId);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const username = url.searchParams.get("username") || "";
    const password = url.searchParams.get("password") || "";
    const action = url.searchParams.get("action") || "";
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";

    const check = validateUser(username, password);

    if (url.pathname.endsWith("/player_api.php")) {
      if (!check.valid) {
        return new Response(
          JSON.stringify({ user_info: { auth: 0, status: check.reason } }),
          {
            status: 401,
            headers: { "Content-Type": "application/json; charset=utf-8" }
          }
        );
      }

      const connCheck = await checkAndRegisterConnection(
        env,
        username,
        check.user.maxConnections,
        clientIp
      );

      if (!connCheck.allowed) {
        return new Response(
          JSON.stringify({
            user_info: {
              auth: 0,
              status: "MaxConnectionsReached",
              max_connections: String(check.user.maxConnections),
              active_cons: String(connCheck.activeCount)
            }
          }),
          {
            status: 429,
            headers: { "Content-Type": "application/json; charset=utf-8" }
          }
        );
      }

      const sourceUrl = getUserM3UUrl(check.user);
      const upstream = await fetch(sourceUrl, {
        headers: { "User-Agent": "Mozilla/5.0" }
      });
      const m3uText = upstream.ok ? await upstream.text() : "";
      const { categories, streams } = parseM3U(m3uText);

      const categoryIdFilter = url.searchParams.get("category_id");

      if (action === "get_live_categories") {
        return new Response(JSON.stringify(categories), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      if (action === "get_live_streams") {
        const filtered = categoryIdFilter
          ? streams.filter((s) => s.category_id === String(categoryIdFilter))
          : streams;
        return new Response(JSON.stringify(filtered), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      if (
        action === "get_vod_categories" ||
        action === "get_vod_streams" ||
        action === "get_series_categories" ||
        action === "get_series"
      ) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      const payload = {
        user_info: {
          username,
          password,
          auth: 1,
          status: "Active",
          exp_date: check.user.expDate ? String(check.user.expDate) : null,
          is_trial: "0",
          active_cons: String(connCheck.activeCount),
          created_at: "1700000000",
          max_connections: String(check.user.maxConnections || 1),
          allowed_output_formats: ["m3u8", "ts"]
        },
        server_info: {
          url: url.hostname,
          port: "443",
          https_port: "443",
          server_protocol: "https",
          rtmp_port: "8880",
          timezone: "America/Mexico_City",
          timestamp_now: Math.floor(Date.now() / 1000)
        }
      };

      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const liveMatch = url.pathname.match(/\/live\/([^/]+)\/([^/]+)\/([^/]+)$/);
    if (liveMatch) {
      const streamUser = decodeURIComponent(liveMatch[1]);
      const streamPass = decodeURIComponent(liveMatch[2]);
      const streamFile = liveMatch[3];
      const streamCheck = validateUser(streamUser, streamPass);

      if (!streamCheck.valid) {
        return new Response("Acceso denegado al canal.", { status: 401 });
      }

      const connCheck = await checkAndRegisterConnection(
        env,
        streamUser,
        streamCheck.user.maxConnections,
        clientIp
      );

      if (!connCheck.allowed) {
        return new Response("Límite de conexiones simultáneas alcanzado.", { status: 429 });
      }

      const sourceUrl = getUserM3UUrl(streamCheck.user);
      const upstream = await fetch(sourceUrl, {
        headers: { "User-Agent": "Mozilla/5.0" }
      });
      if (!upstream.ok) {
        return new Response("Error al leer la lista de canales.", { status: 502 });
      }

      const m3uText = await upstream.text();
      const { streams } = parseM3U(m3uText);
      const targetStream = findStreamById(streams, streamFile);

      if (!targetStream || !targetStream.direct_source) {
        return new Response("Canal no encontrado.", { status: 404 });
      }

      return Response.redirect(targetStream.direct_source, 302);
    }

    if (!check.valid) {
      return new Response("Acceso denegado: cuenta inactiva, vencida o credenciales incorrectas.", {
        status: 401
      });
    }

    const connCheck = await checkAndRegisterConnection(
      env,
      username,
      check.user.maxConnections,
      clientIp
    );

    if (!connCheck.allowed) {
      return new Response("Límite de conexiones simultáneas alcanzado para este usuario.", {
        status: 429
      });
    }

    const sourceUrl = getUserM3UUrl(check.user);
    const upstream = await fetch(sourceUrl, {
      headers: { "User-Agent": "Mozilla/5.0" }
    });

    if (!upstream.ok) {
      return new Response("Error al obtener la lista de origen.", {
        status: 502
      });
    }

    const m3uText = await upstream.text();
    return new Response(m3uText, {
      status: 200,
      headers: {
        "Content-Type": "audio/x-mpegurl; charset=utf-8",
        "Content-Disposition": 'inline; filename="playlist.m3u"'
      }
    });
  }
};