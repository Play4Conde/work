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

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const username = url.searchParams.get("username") || "";
    const password = url.searchParams.get("password") || "";
    const check = validateUser(username, password);

    if (url.pathname.endsWith("/player_api.php")) {
      const payload = check.valid
        ? {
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
          }
        : {
            user_info: { auth: 0, status: check.reason }
          };

      return new Response(JSON.stringify(payload), {
        status: isValidStatus(check.valid),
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

function isValidStatus(valid) {
  return valid ? 200 : 401;
}