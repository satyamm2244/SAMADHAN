import http from 'node:http';
import type { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';

export interface InvokeResponse {
  status: number;
  headers: http.OutgoingHttpHeaders;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  text: string;
}

class InMemorySocket extends PassThrough {
  remoteAddress = '127.0.0.1';
  override writable = true;
  cork() {}
  uncork() {}
}

export function invokeApp(
  app: Express,
  method: string,
  url: string,
  options: {
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<InvokeResponse> {
  return new Promise((resolve, reject) => {
    const reqSocket = new InMemorySocket();
    const resSocket = new InMemorySocket();

    const req = new http.IncomingMessage(reqSocket as unknown as Socket);
    req.method = method.toUpperCase();
    req.url = url;
    req.headers = {
      host: 'localhost',
      ...Object.fromEntries(
        Object.entries(options.headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
      ),
    };

    const rawBody =
      options.body !== undefined ? JSON.stringify(options.body) : undefined;
    if (rawBody !== undefined) {
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(Buffer.byteLength(rawBody));
    }

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    res.assignSocket(resSocket as unknown as Socket);

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((
      chunk: unknown,
      encoding?: BufferEncoding | ((error: Error | null | undefined) => void),
      cb?: (error: Error | null | undefined) => void,
    ) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      if (typeof encoding === 'function') {
        encoding(null);
        return true;
      }
      if (typeof cb === 'function') cb(null);
      return origWrite(chunk as string, encoding as BufferEncoding, cb);
    }) as typeof res.write;

    res.end = ((
      chunk?: unknown,
      encoding?: BufferEncoding | (() => void),
      cb?: () => void,
    ) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        // Non-JSON response body
      }
      const headers = res.getHeaders();
      const status = res.statusCode;

      if (typeof encoding === 'function') {
        origEnd(chunk as string, encoding);
      } else {
        origEnd(chunk as string, encoding as BufferEncoding, cb);
      }
      resolve({ status, headers, body: parsed, text });
      return res;
    }) as typeof res.end;

    app(req, res, (err?: unknown) => {
      if (err) reject(err);
    });

    if (rawBody !== undefined) {
      req.push(rawBody);
    }
    req.push(null);
  });
}
