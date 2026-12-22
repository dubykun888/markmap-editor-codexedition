const messages = {
  INVALID_REQUEST: '请求格式无效。',
  METHOD_NOT_FOUND: '未知的操作。',
  FORBIDDEN: '此路径不允许访问。',
  NOT_FOUND: '文件或目录不存在。',
  UNSUPPORTED_TYPE: '仅支持 UTF-8 编码的 Markdown 或文本文件。',
  TOO_LARGE: '文件或请求超过大小限制。',
  CONFLICT: '磁盘上的文件已更改或被删除。',
  ALREADY_EXISTS: '同名文件已存在。',
  IO_ERROR: '无法完成文件操作。',
}

export class HostError extends Error {
  constructor(code, details = {}) {
    super(messages[code])
    this.code = code
    this.details = details
  }
}

export function asHostError(error) {
  if (error instanceof HostError) return error
  // Do not expose native errors, which may contain paths, OS details or stacks.
  switch (error?.code) {
    case 'ENOENT': case 'ENOTDIR': return new HostError('NOT_FOUND')
    case 'EACCES': case 'EPERM': case 'ELOOP': return new HostError('FORBIDDEN')
    case 'EISDIR': return new HostError('UNSUPPORTED_TYPE')
    case 'ENAMETOOLONG': case 'EINVAL': return new HostError('INVALID_REQUEST')
    case 'EEXIST': return new HostError('ALREADY_EXISTS')
    default: return new HostError('IO_ERROR')
  }
}
