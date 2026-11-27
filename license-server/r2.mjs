import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB
const DEFAULT_QUOTA_BYTES = 500 * 1024 * 1024; // 500 MB per licensed customer
const DEFAULT_URL_TTL_SECONDS = 300; // 5 minutes

export function getR2ConfigFromEnv(env = process.env) {
  const accountId = String(env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = String(env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = String(env.R2_BUCKET_NAME || 'bs-jewellers-backups').trim();
  const region = String(env.R2_REGION || 'auto').trim() || 'auto';

  const endpointOverride = String(env.R2_ENDPOINT || '').trim().replace(/\/+$/, '');
  let normalizedOverride = endpointOverride;
  if (normalizedOverride) {
    try {
      normalizedOverride = new URL(normalizedOverride).origin;
    } catch {
      // Keep raw string if invalid URL
    }
  }

  const endpoint =
    normalizedOverride || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');

  const maxFileBytes = Number(env.CLOUD_BACKUP_MAX_FILE_BYTES || DEFAULT_MAX_FILE_BYTES);
  const quotaBytes = Number(env.CLOUD_BACKUP_QUOTA_BYTES || DEFAULT_QUOTA_BYTES);
  const urlTtlSeconds = Number(env.CLOUD_BACKUP_URL_TTL_SECONDS || DEFAULT_URL_TTL_SECONDS);

  const configured = Boolean(accountId && accessKeyId && secretAccessKey && bucket && endpoint);

  return {
    configured,
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    endpoint,
    region,
    maxFileBytes: Number.isFinite(maxFileBytes) && maxFileBytes > 0 ? maxFileBytes : DEFAULT_MAX_FILE_BYTES,
    quotaBytes: Number.isFinite(quotaBytes) && quotaBytes > 0 ? quotaBytes : DEFAULT_QUOTA_BYTES,
    urlTtlSeconds:
      Number.isFinite(urlTtlSeconds) && urlTtlSeconds >= 30 && urlTtlSeconds <= 3600
        ? Math.floor(urlTtlSeconds)
        : DEFAULT_URL_TTL_SECONDS
  };
}

export function createR2S3Client(config) {
  if (!config?.configured) {
    throw new Error('Cloudflare R2 is not configured on the server.');
  }
  return new S3Client({
    region: config.region || 'auto',
    endpoint: config.endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey
    }
  });
}

/**
 * Generate a short-lived presigned URL using @aws-sdk/client-s3 + @aws-sdk/s3-request-presigner.
 */
export async function presignR2Url({
  config,
  method,
  objectKey,
  expiresInSeconds,
  contentType,
  contentLength
}) {
  const client = createR2S3Client(config);
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const ttl = Math.max(30, Math.min(3600, Number(expiresInSeconds || config.urlTtlSeconds || 300)));

  if (normalizedMethod === 'PUT') {
    const command = new PutObjectCommand({
      Bucket: config.bucket,
      Key: objectKey,
      ...(contentType ? { ContentType: contentType } : {}),
      ...(typeof contentLength === 'number' && Number.isFinite(contentLength)
        ? { ContentLength: contentLength }
        : {})
    });
    return getSignedUrl(client, command, { expiresIn: ttl });
  }

  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: objectKey
  });
  return getSignedUrl(client, command, { expiresIn: ttl });
}

export async function headR2Object({ config, objectKey }) {
  const client = createR2S3Client(config);
  try {
    const res = await client.send(
      new HeadObjectCommand({
        Bucket: config.bucket,
        Key: objectKey
      })
    );
    return {
      exists: true,
      contentLength: Number(res.ContentLength || 0),
      etag: res.ETag ? String(res.ETag).replace(/"/g, '') : ''
    };
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode;
    if (status === 404 || err?.name === 'NotFound') {
      return { exists: false, contentLength: 0, etag: '' };
    }
    throw err;
  }
}

export async function readR2ObjectHeaderBytes({ config, objectKey, byteCount = 7 }) {
  const client = createR2S3Client(config);
  const res = await client.send(
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: objectKey,
      Range: `bytes=0-${Math.max(0, byteCount - 1)}`
    })
  );
  if (!res.Body) {
    return Buffer.alloc(0);
  }
  const bytes = await res.Body.transformToByteArray();
  return Buffer.from(bytes);
}

export async function listR2ObjectsByPrefix({ config, prefix }) {
  const client = createR2S3Client(config);
  const res = await client.send(
    new ListObjectsV2Command({
      Bucket: config.bucket,
      Prefix: prefix
    })
  );
  return res.Contents ?? [];
}

export async function deleteR2Object({ config, objectKey }) {
  const client = createR2S3Client(config);
  await client.send(
    new DeleteObjectCommand({
      Bucket: config.bucket,
      Key: objectKey
    })
  );
  return { deleted: true };
}
