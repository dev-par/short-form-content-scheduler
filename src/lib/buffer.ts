import { env } from "node:process";

type BufferOrganization = {
  id: string;
  name: string;
};

export type BufferChannel = {
  id: string;
  name: string;
  service: string;
  type: string;
};

type BufferResponseError = {
  message?: string;
  errors?: { message: string }[];
};

export async function bufferRequest<T>(url: string, options: RequestInit): Promise<T> {
  const key = env.BUFFER_API_KEY?.trim();
  if (!key) throw new Error("BUFFER_API_KEY is missing.");

  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${key}`);

  const response = await fetch(url, {
    ...options,
    headers,
    redirect: "error",
    cache: "no-store",
  });

  const result = (await response.json().catch(() => null)) as (T & BufferResponseError) | null;
  if (!response.ok) {
    const message = result?.message ?? result?.errors?.[0]?.message ?? response.statusText;
    throw new Error(`Buffer HTTP ${response.status}: ${message.replaceAll(key, "[redacted]")}`);
  }
  if (!result) throw new Error("Buffer returned an empty or invalid JSON response.");
  return result;
}

export async function bufferQuery<T>(query: string, variables: Record<string, unknown> = {}) {
  const result = await bufferRequest<{ data?: T; errors?: { message: string }[] }>(
    "https://api.buffer.com",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (result.errors?.length || !result.data) {
    const message = result.errors?.map((error) => error.message).join(" | ") || "Buffer returned no data.";
    const key = env.BUFFER_API_KEY?.trim();
    throw new Error(key ? message.replaceAll(key, "[redacted]") : message);
  }
  return result.data;
}

export async function listBufferChannels() {
  const { account } = await bufferQuery<{ account: { organizations: BufferOrganization[] } }>(
    "query Organizations { account { organizations { id name } } }",
  );

  return Promise.all(
    account.organizations.map(async (organization) => {
      const { channels } = await bufferQuery<{ channels: BufferChannel[] }>(
        `query Channels($input: ChannelsInput!) {
          channels(input: $input) { id name service type }
        }`,
        { input: { organizationId: organization.id } },
      );
      return { organization, channels };
    }),
  );
}
