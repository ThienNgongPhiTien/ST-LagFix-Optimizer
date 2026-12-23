declare namespace NodeJS {
    interface ErrnoException extends Error {
        errno?: number;
        code?: string;
        path?: string;
        syscall?: string;
    }

    interface Dict<T> {
        [key: string]: T | undefined;
    }

    interface ProcessEnv extends Dict<string> {
        NODE_ENV?: string;
        PATH?: string;
        Path?: string;
        PATHEXT?: string;
        TERMUX_VERSION?: string;
        ANDROID_ROOT?: string;
        HOME?: string;
        USERPROFILE?: string;
        LOCALAPPDATA?: string;
        APPDATA?: string;
    }

    interface Timeout {
        unref(): this;
        ref(): this;
        refresh(): this;
        hasRef(): boolean;
    }

    interface EventEmitterLike {
        on(event: string | symbol, listener: (...args: any[]) => void): this;
        once(event: string | symbol, listener: (...args: any[]) => void): this;
        off(event: string | symbol, listener: (...args: any[]) => void): this;
        removeListener(event: string | symbol, listener: (...args: any[]) => void): this;
        removeAllListeners(event?: string | symbol): this;
        emit(event: string | symbol, ...args: any[]): boolean;
    }

    interface Process extends EventEmitterLike {
        argv: string[];
        env: ProcessEnv;
        platform: string;
        arch: string;
        version: string;
        versions: Record<string, string | undefined>;
        pid: number;
        ppid: number;
        execPath: string;
        exitCode?: number | string | null;
        stdout: any;
        stderr: any;
        stdin: any;
        cwd(): string;
        chdir(dir: string): void;
        exit(code?: number | string | null): never;
        nextTick(callback: (...args: any[]) => void, ...args: any[]): void;
        memoryUsage(): { rss: number; heapTotal: number; heapUsed: number; external: number; arrayBuffers: number };
        hrtime: {
            (time?: [number, number]): [number, number];
            bigint(): bigint;
        };
        uptime(): number;
        kill(pid: number, signal?: string | number): boolean;
    }

    interface CommonJSModule {
        id: string;
        path: string;
        filename: string;
        exports: any;
        loaded: boolean;
        parent?: CommonJSModule | null;
        children: CommonJSModule[];
    }

    interface RequireFunction {
        (id: string): any;
        resolve(id: string, options?: { paths?: string[] }): string;
        cache: Dict<CommonJSModule>;
    }
}

type BufferEncoding =
    | 'ascii'
    | 'utf8'
    | 'utf-8'
    | 'utf16le'
    | 'utf-16le'
    | 'ucs2'
    | 'ucs-2'
    | 'base64'
    | 'base64url'
    | 'latin1'
    | 'binary'
    | 'hex';

interface Buffer extends Uint8Array<ArrayBuffer> {
    toString(encoding?: BufferEncoding, start?: number, end?: number): string;
    equals(otherBuffer: Uint8Array): boolean;
    compare(target: Uint8Array, targetStart?: number, targetEnd?: number, sourceStart?: number, sourceEnd?: number): number;
    subarray(start?: number, end?: number): Buffer;
    slice(start?: number, end?: number): Buffer;
    copy(target: Uint8Array, targetStart?: number, sourceStart?: number, sourceEnd?: number): number;
    write(string: string, encoding?: BufferEncoding): number;
    write(string: string, offset: number, encoding?: BufferEncoding): number;
    write(string: string, offset: number, length: number, encoding?: BufferEncoding): number;
    readUInt8(offset?: number): number;
    readUInt16BE(offset?: number): number;
    readUInt32BE(offset?: number): number;
    readUInt32LE(offset?: number): number;
    readInt32BE(offset?: number): number;
    writeUInt32BE(value: number, offset?: number): number;
    writeUInt32LE(value: number, offset?: number): number;
    indexOf(value: string | number | Uint8Array, byteOffset?: number, encoding?: BufferEncoding): number;
    includes(value: string | number | Uint8Array, byteOffset?: number, encoding?: BufferEncoding): boolean;
    toJSON(): { type: 'Buffer'; data: number[] };
}

interface BufferConstructor {
    new (str: string, encoding?: BufferEncoding): Buffer;
    new (size: number): Buffer;
    new (array: ArrayBufferLike | ArrayLike<number>): Buffer;
    from(value: ArrayBuffer | SharedArrayBuffer, byteOffset?: number, length?: number): Buffer;
    from(data: string, encoding?: BufferEncoding): Buffer;
    from(data: ArrayLike<number> | Uint8Array): Buffer;
    alloc(size: number, fill?: string | Uint8Array | number, encoding?: BufferEncoding): Buffer;
    allocUnsafe(size: number): Buffer;
    allocUnsafeSlow(size: number): Buffer;
    concat(list: ReadonlyArray<Uint8Array>, totalLength?: number): Buffer;
    isBuffer(obj: unknown): obj is Buffer;
    isEncoding(encoding: string): encoding is BufferEncoding;
    byteLength(string: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, encoding?: BufferEncoding): number;
    compare(buf1: Uint8Array, buf2: Uint8Array): -1 | 0 | 1;
}

declare var process: NodeJS.Process;
declare var Buffer: BufferConstructor;
declare var require: NodeJS.RequireFunction;
declare var module: NodeJS.CommonJSModule;
declare var exports: any;
declare var __dirname: string;
declare var __filename: string;

declare function setImmediate(callback: (...args: any[]) => void, ...args: any[]): NodeJS.Timeout;
declare function clearImmediate(immediateId: NodeJS.Timeout | undefined): void;

declare module 'node:fs' {
    export interface Dirent {
        name: string;
        parentPath?: string;
        path?: string;
        isFile(): boolean;
        isDirectory(): boolean;
        isSymbolicLink(): boolean;
        isBlockDevice(): boolean;
        isCharacterDevice(): boolean;
        isFIFO(): boolean;
        isSocket(): boolean;
    }

    export interface Stats {
        size: number;
        mode: number;
        ino?: number;
        dev?: number;
        mtimeMs: number;
        ctimeMs: number;
        atimeMs: number;
        birthtimeMs: number;
        mtime: Date;
        ctime: Date;
        atime: Date;
        isFile(): boolean;
        isDirectory(): boolean;
        isSymbolicLink(): boolean;
    }

    export interface BigIntStats {
        size: bigint;
        mode: bigint;
        ino: bigint;
        dev: bigint;
        mtimeMs: bigint;
        ctimeMs: bigint;
        atimeMs: bigint;
        birthtimeMs: bigint;
        mtimeNs: bigint;
        ctimeNs: bigint;
        atimeNs: bigint;
        birthtimeNs: bigint;
        mtime: Date;
        ctime: Date;
        atime: Date;
        isFile(): boolean;
        isDirectory(): boolean;
        isSymbolicLink(): boolean;
    }

    export interface FsPromisesApi {
        readFile(path: any, options?: any): Promise<any>;
        writeFile(path: any, data: any, options?: any): Promise<void>;
        mkdir(path: any, options?: any): Promise<string | undefined>;
        readdir(path: any, options?: any): Promise<any[]>;
        stat(path: any, options?: any): Promise<Stats>;
        lstat(path: any, options?: any): Promise<Stats>;
        rm(path: any, options?: any): Promise<void>;
        unlink(path: any): Promise<void>;
        rename(oldPath: any, newPath: any): Promise<void>;
        copyFile(src: any, dest: any, mode?: number): Promise<void>;
        chmod(path: any, mode: number | string): Promise<void>;
        access(path: any, mode?: number): Promise<void>;
        open(path: any, flags?: string | number, mode?: number | string): Promise<any>;
        realpath(path: any, options?: any): Promise<string>;
        appendFile(path: any, data: any, options?: any): Promise<void>;
    }

    export const constants: Record<string, number>;
    export const promises: FsPromisesApi;

    export function existsSync(path: any): boolean;
    export function readFileSync(path: any, options: BufferEncoding | { encoding: BufferEncoding; flag?: string }): string;
    export function readFileSync(path: any, options?: { encoding?: null; flag?: string } | null): Buffer;
    export function readFileSync(path: any, options?: any): any;
    export function writeFileSync(path: any, data: any, options?: any): void;
    export function appendFileSync(path: any, data: any, options?: any): void;
    export function mkdirSync(path: any, options?: any): string | undefined;
    export function mkdtempSync(prefix: string, options?: any): string;
    export function readdirSync(path: any, options: { withFileTypes: true; encoding?: BufferEncoding; recursive?: boolean }): Dirent[];
    export function readdirSync(path: any, options?: any): any[];
    export function statSync(path: any, options: { bigint: true; throwIfNoEntry: false }): BigIntStats | undefined;
    export function statSync(path: any, options: { bigint: true; throwIfNoEntry?: boolean }): BigIntStats;
    export function statSync(path: any, options: { bigint?: false; throwIfNoEntry: false }): Stats | undefined;
    export function statSync(path: any, options?: any): Stats;
    export function lstatSync(path: any, options?: any): Stats;
    export function fstatSync(fd: number, options?: any): Stats;
    export function statfsSync(path: any, options?: any): {
        type: number;
        bsize: number;
        blocks: number;
        bfree: number;
        bavail: number;
        files: number;
        ffree: number;
    };
    export function rmSync(path: any, options?: any): void;
    export function unlinkSync(path: any): void;
    export function renameSync(oldPath: any, newPath: any): void;
    export function copyFileSync(src: any, dest: any, mode?: number): void;
    export function cpSync(src: any, dest: any, options?: any): void;
    export function chmodSync(path: any, mode: number | string): void;
    export function accessSync(path: any, mode?: number): void;
    export function realpathSync(path: any, options?: any): string;
    export function openSync(path: any, flags: string | number, mode?: number | string): number;
    export function closeSync(fd: number): void;
    export function readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number | null): number;
    export function writeSync(fd: number, buffer: any, offset?: any, length?: any, position?: any): number;
    export function fsyncSync(fd: number): void;
    export function createReadStream(path: any, options?: any): any;
    export function createWriteStream(path: any, options?: any): any;
    export function watch(filename: any, options?: any, listener?: any): any;
    export function readFile(path: any, options?: any, callback?: any): void;
    export function writeFile(path: any, data: any, options?: any, callback?: any): void;
    export function stat(path: any, options?: any, callback?: any): void;

    const fsDefault: typeof import('node:fs');
    export default fsDefault;
}

declare module 'node:fs/promises' {
    import type { Stats } from 'node:fs';
    export function readFile(path: any, options?: any): Promise<any>;
    export function writeFile(path: any, data: any, options?: any): Promise<void>;
    export function appendFile(path: any, data: any, options?: any): Promise<void>;
    export function mkdir(path: any, options?: any): Promise<string | undefined>;
    export function readdir(path: any, options?: any): Promise<any[]>;
    export function stat(path: any, options?: any): Promise<Stats>;
    export function lstat(path: any, options?: any): Promise<Stats>;
    export function rm(path: any, options?: any): Promise<void>;
    export function unlink(path: any): Promise<void>;
    export function rename(oldPath: any, newPath: any): Promise<void>;
    export function copyFile(src: any, dest: any, mode?: number): Promise<void>;
    export function chmod(path: any, mode: number | string): Promise<void>;
    export function access(path: any, mode?: number): Promise<void>;
    export function realpath(path: any, options?: any): Promise<string>;
    export function open(path: any, flags?: string | number, mode?: number | string): Promise<any>;
    const fspDefault: typeof import('node:fs/promises');
    export default fspDefault;
}

declare module 'node:path' {
    export interface ParsedPath {
        root: string;
        dir: string;
        base: string;
        ext: string;
        name: string;
    }

    export const sep: '\\' | '/';
    export const delimiter: ';' | ':';
    export const posix: typeof import('node:path');
    export const win32: typeof import('node:path');
    export function resolve(...paths: string[]): string;
    export function join(...paths: string[]): string;
    export function relative(from: string, to: string): string;
    export function dirname(p: string): string;
    export function basename(p: string, suffix?: string): string;
    export function extname(p: string): string;
    export function normalize(p: string): string;
    export function isAbsolute(p: string): boolean;
    export function parse(p: string): ParsedPath;
    export function format(pathObject: Partial<ParsedPath>): string;

    const pathDefault: typeof import('node:path');
    export default pathDefault;
}

declare module 'node:http' {
    export interface IncomingHttpHeaders {
        [header: string]: string | string[] | undefined;
    }

    export interface IncomingMessage extends NodeJS.EventEmitterLike {
        method?: string;
        url?: string;
        headers: IncomingHttpHeaders;
        statusCode?: number;
        statusMessage?: string;
        socket?: any;
        destroy(error?: Error): this;
    }

    export interface ServerResponse extends NodeJS.EventEmitterLike {
        statusCode: number;
        statusMessage: string;
        headersSent: boolean;
        setHeader(name: string, value: number | string | ReadonlyArray<string>): this;
        getHeader(name: string): number | string | string[] | undefined;
        writeHead(statusCode: number, headers?: Record<string, any>): this;
        write(chunk: any, encoding?: any, cb?: any): boolean;
        end(chunk?: any, encoding?: any, cb?: any): this;
    }

    export interface Server extends NodeJS.EventEmitterLike {
        listen(...args: any[]): this;
        close(callback?: (err?: Error) => void): this;
        address(): string | { port: number; family: string; address: string } | null;
    }

    export class Agent {
        constructor(options?: any);
        destroy(): void;
    }
    export let globalAgent: Agent;
    export function createServer(requestListener?: (req: IncomingMessage, res: ServerResponse) => void): Server;
    export function request(url: any, options?: any, callback?: any): any;
    export function get(url: any, options?: any, callback?: any): any;
    const httpDefault: typeof import('node:http');
    export default httpDefault;
}

declare module 'node:url' {
    export function fileURLToPath(url: string | URL): string;
    export function pathToFileURL(path: string): URL;
    const urlDefault: typeof import('node:url');
    export default urlDefault;
}

declare module 'node:crypto' {
    export interface Hash {
        update(data: string | Uint8Array, inputEncoding?: BufferEncoding): Hash;
        digest(): Buffer;
        digest(encoding: BufferEncoding): string;
    }

    export function createHash(algorithm: string, options?: any): Hash;
    export function hash(algorithm: string, data: string | Uint8Array, outputEncoding: BufferEncoding): string;
    export function hash(algorithm: string, data: string | Uint8Array): Buffer;
    export function randomBytes(size: number): Buffer;
    export function randomUUID(): string;
    export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
    const cryptoDefault: typeof import('node:crypto');
    export default cryptoDefault;
}

declare module 'node:os' {
    export const EOL: string;
    export function platform(): string;
    export function arch(): string;
    export function type(): string;
    export function release(): string;
    export function version(): string;
    export function totalmem(): number;
    export function freemem(): number;
    export function cpus(): Array<{ model: string; speed: number; times: Record<string, number> }>;
    export function homedir(): string;
    export function tmpdir(): string;
    export function hostname(): string;
    export function availableParallelism(): number;
    const osDefault: typeof import('node:os');
    export default osDefault;
}

declare module 'node:child_process' {
    export interface SpawnSyncOptions {
        cwd?: string | URL;
        input?: string | Uint8Array;
        stdio?: any;
        env?: NodeJS.ProcessEnv;
        encoding?: BufferEncoding | 'buffer';
        timeout?: number;
        maxBuffer?: number;
        shell?: boolean | string;
        windowsHide?: boolean;
    }

    export interface SpawnSyncReturns<T = string | Buffer> {
        pid: number;
        output: Array<T | null>;
        stdout: T;
        stderr: T;
        status: number | null;
        signal: string | null;
        error?: NodeJS.ErrnoException;
    }

    export interface ChildProcess extends NodeJS.EventEmitterLike {
        pid?: number;
        stdout: any;
        stderr: any;
        stdin: any;
        killed: boolean;
        exitCode: number | null;
        kill(signal?: string | number): boolean;
        unref(): this;
        ref(): this;
    }

    export function spawn(command: string, args?: ReadonlyArray<string>, options?: any): ChildProcess;
    export function spawnSync(command: string, args?: ReadonlyArray<string>, options?: SpawnSyncOptions): SpawnSyncReturns;
    export function spawnSync(command: string, options?: SpawnSyncOptions): SpawnSyncReturns;
    export function exec(command: string, options?: any, callback?: any): ChildProcess;
    export function execFile(file: string, args?: any, options?: any, callback?: any): ChildProcess;
    export function execFileSync(file: string, args?: ReadonlyArray<string>, options?: SpawnSyncOptions): any;
    const cpDefault: typeof import('node:child_process');
    export default cpDefault;
}

declare module 'node:worker_threads' {
    export class Worker implements NodeJS.EventEmitterLike {
        constructor(filename: string | URL, options?: any);
        on(event: string | symbol, listener: (...args: any[]) => void): this;
        once(event: string | symbol, listener: (...args: any[]) => void): this;
        off(event: string | symbol, listener: (...args: any[]) => void): this;
        removeListener(event: string | symbol, listener: (...args: any[]) => void): this;
        removeAllListeners(event?: string | symbol): this;
        emit(event: string | symbol, ...args: any[]): boolean;
        postMessage(value: any, transferList?: any[]): void;
        terminate(): Promise<number>;
        unref(): void;
        ref(): void;
    }

    export const isMainThread: boolean;
    export const parentPort: any;
    export const workerData: any;
    export const threadId: number;
    const wtDefault: typeof import('node:worker_threads');
    export default wtDefault;
}

declare module 'node:sqlite' {
    export interface StatementSync {
        run(...params: any[]): { changes: number | bigint; lastInsertRowid: number | bigint };
        get(...params: any[]): any;
        all(...params: any[]): any[];
        setReturnArrays?(enabled: boolean): void;
        setReadBigInts?(enabled: boolean): void;
    }

    export class DatabaseSync {
        constructor(location: string, options?: { open?: boolean; readOnly?: boolean; allowExtension?: boolean });
        exec(sql: string): void;
        prepare(sql: string): StatementSync;
        close(): void;
        isOpen?: boolean;
    }

    const sqliteDefault: typeof import('node:sqlite');
    export default sqliteDefault;
}

declare module 'bun:sqlite' {
    export class Database {
        constructor(filename?: string, options?: any);
        exec(sql: string): void;
        prepare(sql: string): {
            run(...params: any[]): any;
            get(...params: any[]): any;
            all(...params: any[]): any[];
        };
        close(): void;
    }
    const bunSqliteDefault: { Database: typeof Database };
    export default bunSqliteDefault;
}

declare module 'node:zlib' {
    export const constants: Record<string, number>;
    export function crc32(data: string | Uint8Array, value?: number): number;
    export function gzipSync(buf: string | Uint8Array, options?: any): Buffer;
    export function gunzipSync(buf: Uint8Array, options?: any): Buffer;
    export function deflateSync(buf: string | Uint8Array, options?: any): Buffer;
    export function inflateSync(buf: Uint8Array, options?: any): Buffer;
    export function brotliCompressSync(buf: string | Uint8Array, options?: any): Buffer;
    export function brotliDecompressSync(buf: Uint8Array, options?: any): Buffer;
    export function zstdCompressSync(buf: string | Uint8Array, options?: any): Buffer;
    export function zstdDecompressSync(buf: Uint8Array, options?: any): Buffer;
    export function createGzip(options?: any): any;
    export function createGunzip(options?: any): any;
    export function createBrotliCompress(options?: any): any;
    export function createZstdCompress(options?: any): any;
    export function gzip(buf: string | Uint8Array, options: any, callback: (error: Error | null, result: Buffer) => void): void;
    export function gzip(buf: string | Uint8Array, callback: (error: Error | null, result: Buffer) => void): void;
    export function zstdCompress(buf: string | Uint8Array, options: any, callback: (error: Error | null, result: Buffer) => void): void;
    export function zstdCompress(buf: string | Uint8Array, callback: (error: Error | null, result: Buffer) => void): void;
    const zlibDefault: typeof import('node:zlib');
    export default zlibDefault;
}

declare module 'node:stream' {
    export class Readable implements NodeJS.EventEmitterLike {
        on(event: string | symbol, listener: (...args: any[]) => void): this;
        once(event: string | symbol, listener: (...args: any[]) => void): this;
        off(event: string | symbol, listener: (...args: any[]) => void): this;
        removeListener(event: string | symbol, listener: (...args: any[]) => void): this;
        removeAllListeners(event?: string | symbol): this;
        emit(event: string | symbol, ...args: any[]): boolean;
        pipe(dest: any, options?: any): any;
        destroy(error?: Error): this;
        static from(iterable: any, options?: any): Readable;
    }

    export class Writable implements NodeJS.EventEmitterLike {
        on(event: string | symbol, listener: (...args: any[]) => void): this;
        once(event: string | symbol, listener: (...args: any[]) => void): this;
        off(event: string | symbol, listener: (...args: any[]) => void): this;
        removeListener(event: string | symbol, listener: (...args: any[]) => void): this;
        removeAllListeners(event?: string | symbol): this;
        emit(event: string | symbol, ...args: any[]): boolean;
        write(chunk: any, encoding?: any, cb?: any): boolean;
        end(chunk?: any, encoding?: any, cb?: any): this;
        destroy(error?: Error): this;
    }

    export function pipeline(...streams: any[]): any;
    export function finished(stream: any, options?: any, callback?: any): any;
    const streamDefault: typeof import('node:stream');
    export default streamDefault;
}

declare module 'node:events' {
    export class EventEmitter implements NodeJS.EventEmitterLike {
        on(event: string | symbol, listener: (...args: any[]) => void): this;
        once(event: string | symbol, listener: (...args: any[]) => void): this;
        off(event: string | symbol, listener: (...args: any[]) => void): this;
        removeListener(event: string | symbol, listener: (...args: any[]) => void): this;
        removeAllListeners(event?: string | symbol): this;
        emit(event: string | symbol, ...args: any[]): boolean;
    }

    export function once(emitter: any, name: string | symbol, options?: any): Promise<any[]>;
    const eventsDefault: typeof import('node:events');
    export default eventsDefault;
}

declare module 'node:util' {
    export function promisify(fn: any): any;
    export function inspect(object: any, options?: any): string;
    export function format(...args: any[]): string;
    const utilDefault: typeof import('node:util');
    export default utilDefault;
}

declare module 'node:module' {
    export function createRequire(filename: string | URL): NodeJS.RequireFunction;
    export function enableCompileCache(cacheDir?: string): { status: number; directory?: string; message?: string };
    export function syncBuiltinESMExports(): void;
    const moduleDefault: typeof import('node:module');
    export default moduleDefault;
}

declare module 'node:net' {
    export class Socket implements NodeJS.EventEmitterLike {
        constructor(options?: any);
        on(event: string | symbol, listener: (...args: any[]) => void): this;
        once(event: string | symbol, listener: (...args: any[]) => void): this;
        off(event: string | symbol, listener: (...args: any[]) => void): this;
        removeListener(event: string | symbol, listener: (...args: any[]) => void): this;
        removeAllListeners(event?: string | symbol): this;
        emit(event: string | symbol, ...args: any[]): boolean;
        connect(...args: any[]): this;
        setTimeout(timeout: number, callback?: () => void): this;
        destroy(error?: Error): this;
        end(...args: any[]): this;
        write(data: any, encoding?: any, cb?: any): boolean;
    }
    export function isIP(input: string): number;
    export function createServer(options?: any, connectionListener?: any): any;
    export function createConnection(options: any, connectionListener?: any): any;
    const netDefault: typeof import('node:net');
    export default netDefault;
}

declare module 'node:dns' {
    export const promises: {
        lookup(hostname: string, options: { all: true; verbatim?: boolean }): Promise<Array<{ address: string; family: number }>>;
        lookup(hostname: string, options?: any): Promise<{ address: string; family: number }>;
    };
    const dnsDefault: typeof import('node:dns');
    export default dnsDefault;
}

declare module 'node:https' {
    export class Agent {
        constructor(options?: any);
        destroy(): void;
    }
    export let globalAgent: Agent;
    export function request(url: any, options?: any, callback?: any): any;
    export function get(url: any, options?: any, callback?: any): any;
    const httpsDefault: typeof import('node:https');
    export default httpsDefault;
}

declare module 'node:buffer' {
    const _Buffer: BufferConstructor;
    export { _Buffer as Buffer };
    const bufferDefault: { Buffer: BufferConstructor };
    export default bufferDefault;
}

declare module 'node:perf_hooks' {
    export const performance: Performance;
    const perfHooksDefault: { performance: Performance };
    export default perfHooksDefault;
}

declare module 'node:process' {
    const procDefault: NodeJS.Process;
    export default procDefault;
}

declare module 'node:readline' {
    export function createInterface(options: { input: any; output?: any; crlfDelay?: number; terminal?: boolean }): any;
    const readlineDefault: typeof import('node:readline');
    export default readlineDefault;
}

declare module 'node:v8' {
    export function getHeapStatistics(): {
        total_heap_size: number;
        total_heap_size_executable: number;
        total_physical_size: number;
        total_available_size: number;
        used_heap_size: number;
        heap_size_limit: number;
        malloced_memory: number;
        peak_malloced_memory: number;
        does_zap_garbage: number;
    };
    const v8Default: typeof import('node:v8');
    export default v8Default;
}
