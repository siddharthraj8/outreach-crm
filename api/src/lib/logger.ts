export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  debug(event: string, meta?: Record<string, unknown>): void;
  info(event: string, meta?: Record<string, unknown>): void;
  warn(event: string, meta?: Record<string, unknown>): void;
  error(event: string, meta?: Record<string, unknown>): void;
}

export function createLogger(minLevel: LogLevel = 'info'): Logger {
  function write(level: LogLevel, event: string, meta?: Record<string, unknown>): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[minLevel]) {
      return;
    }

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      ...meta,
    };

    const line = JSON.stringify(entry) + '\n';
    if (level === 'error' || level === 'warn') {
      process.stderr.write(line);
      return;
    }
    process.stdout.write(line);
  }

  return {
    debug: (event, meta) => {
      write('debug', event, meta);
    },
    info: (event, meta) => {
      write('info', event, meta);
    },
    warn: (event, meta) => {
      write('warn', event, meta);
    },
    error: (event, meta) => {
      write('error', event, meta);
    },
  };
}
