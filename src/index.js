const M3U_SOURCE_URL = "https://raw.githubusercontent.com/Play4Conde/Tula-IPTV.m3u/refs/heads/main/Tula-IPTV.m3u";

const USERS = {
  "310500": {
    password: "Tula98#kP2mX7",
    maxConnections: "1",
    expDate: null
  },
  "usuario2": {
    password: "ClaveUser2#2026",
    maxConnections: "1",
    expDate: null
  }
};

function validateUser(username, password) {
  const user = USERS[username];
  if (!user || user.password !== password) {
    return { valid: false, reason: "Invalid" };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (user.expDate && nowSec > Number(user.expDate)) {
    return { valid: false, reason: "Expired" };
  }
  return { valid: true, user };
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

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const username = url.searchParams.get("username") || "";
    const password = url.searchParams.get("password") || "";
    const action = url.searchParams.get("action") || "";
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

      const upstream = await fetch(M3U_SOURCE_URL, {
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
          active_cons: "0",
          created_at: "1700000000",
          max_connections: String(check.user.maxConnections || "1"),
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

    if (!check.valid) {
      return new Response("Acceso denegado: usuario o contraseña incorrectos.", {
        status: 401
      });
    }

    const upstream = await fetch(M3U_SOURCE_URL, {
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