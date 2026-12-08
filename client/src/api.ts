let csrf = "";
export function setCsrf(x: string) {
  csrf = x;
}

export async function api<T = any>(
  path: string,
  method = "GET",
  body?: unknown,
  retries = method === "GET" ? 2 : 0,
): Promise<T> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch("/api/v1" + path, {
        method,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

      // If server is temporarily restarting or database reconnecting (502/503), retry idempotent GETs
      if (!res.ok && [502, 503, 504].includes(res.status) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
        continue;
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      return res.status === 204 || res.status === 202
        ? (undefined as T)
        : res.json();
    } catch (err: any) {
      if (attempt < retries && (err.name === "TypeError" || /fetch/i.test(err.message))) {
        await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
        continue;
      }
      throw err;
    }
  }
  throw new Error("Request failed after retries");
}
