import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, FileIcon, Hash, RotateCcw, Upload, X, XCircle } from "lucide-react";
import type { UploadResult } from "@appszone/shared";
import { uploadWithProgress } from "@/lib/upload";
import { toastError, toastSuccess } from "@/lib/toast";
import { formatBytes } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { Modal } from "@/components/ui/Modal";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { Spinner } from "@/components/ui/Spinner";
import { CopyButton } from "@/components/ui/CopyButton";

const inputCls =
    "h-9 w-full rounded-lg border border-gray-200 px-3 text-sm placeholder-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-gray-50";

/** Files uploaded at once; the rest wait their turn. */
const CONCURRENCY = 3;

type ItemStatus = "ready" | "uploading" | "done" | "error";

interface UploadItem {
    id: string;
    file: File;
    /** Optional new name (with extension). Blank = keep the original file name. */
    name: string;
    status: ItemStatus;
    pct: number;
    error?: string;
    result?: UploadResult;
    previewUrl?: string;
}

/** Images the server can re-encode (sharp): everything but SVG and GIF. */
function isConvertible(file: File): boolean {
    return file.type.startsWith("image/") && file.type !== "image/svg+xml" && file.type !== "image/gif";
}

function extOf(name: string): string {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot) : "";
}

/** The name the server will store, as far as the client can tell (it may still add a -1 suffix). */
function finalName(item: UploadItem, convertToWebp: boolean): string {
    const chosen = item.name.trim() || item.file.name;
    const ext = extOf(chosen) || extOf(item.file.name);
    const base = extOf(chosen) ? chosen.slice(0, -extOf(chosen).length) : chosen;
    if (convertToWebp && isConvertible(item.file)) return `${base}.webp`;
    return `${base}${ext}`;
}

export function UploadModal({
    publicId,
    prefix,
    onClose,
    onUploaded,
}: {
    publicId: string;
    prefix: string;
    onClose: () => void;
    onUploaded: () => void;
}) {
    const [tab, setTab] = useState<"files" | "folder">("files");
    const [isPrivate, setIsPrivate] = useState(false);
    const [uploadPrefix, setUploadPrefix] = useState(prefix);

    return (
        <Modal isOpen onClose={onClose} title={`Upload to ${prefix ? `“${prefix}”` : "the bucket root"}`} size="lg">
            <div className="space-y-4">
                <div className="flex gap-1 rounded-lg bg-gray-100 p-1">
                    {(["files", "folder"] as const).map((t) => (
                        <button
                            key={t}
                            onClick={() => setTab(t)}
                            className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                                tab === t ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                            }`}
                        >
                            {t === "files" ? "Files" : "Folder"}
                        </button>
                    ))}
                </div>

                {tab === "files" ? (
                    <FilesTab
                        publicId={publicId}
                        uploadPrefix={uploadPrefix}
                        setUploadPrefix={setUploadPrefix}
                        isPrivate={isPrivate}
                        setIsPrivate={setIsPrivate}
                        onClose={onClose}
                        onUploaded={onUploaded}
                    />
                ) : (
                    <FolderTab
                        publicId={publicId}
                        uploadPrefix={uploadPrefix}
                        setUploadPrefix={setUploadPrefix}
                        isPrivate={isPrivate}
                        setIsPrivate={setIsPrivate}
                        onClose={onClose}
                        onUploaded={onUploaded}
                    />
                )}
            </div>
        </Modal>
    );
}

interface TabProps {
    publicId: string;
    uploadPrefix: string;
    setUploadPrefix: (v: string) => void;
    isPrivate: boolean;
    setIsPrivate: (v: boolean) => void;
    onClose: () => void;
    onUploaded: () => void;
}

function FilesTab({ publicId, uploadPrefix, setUploadPrefix, isPrivate, setIsPrivate, onClose, onUploaded }: TabProps) {
    const [items, setItems] = useState<UploadItem[]>([]);
    const [dragging, setDragging] = useState(false);
    const [convertToWebp, setConvertToWebp] = useState(true);
    const [quality, setQuality] = useState(80);
    const [running, setRunning] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const cancelers = useRef(new Map<string, () => void>());

    // Release thumbnail object URLs when the modal closes.
    const itemsRef = useRef(items);
    itemsRef.current = items;
    useEffect(
        () => () => {
            itemsRef.current.forEach((i) => i.previewUrl && URL.revokeObjectURL(i.previewUrl));
            cancelers.current.forEach((cancel) => cancel());
        },
        [],
    );

    const anyConvertible = useMemo(() => items.some((i) => isConvertible(i.file)), [items]);
    const pending = items.filter((i) => i.status === "ready" || i.status === "error");
    const doneCount = items.filter((i) => i.status === "done").length;

    function addFiles(list: FileList | File[] | null) {
        if (!list) return;
        const added: UploadItem[] = Array.from(list).map((file) => ({
            id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
            file,
            name: "",
            status: "ready",
            pct: 0,
            previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
        }));
        setItems((prev) => [...prev, ...added]);
    }

    function update(id: string, patch: Partial<UploadItem>) {
        setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    }

    function remove(id: string) {
        setItems((prev) => {
            const item = prev.find((i) => i.id === id);
            if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
            return prev.filter((i) => i.id !== id);
        });
    }

    /** Fill the name with a UUID v7, keeping the file's extension. */
    function hashName(item: UploadItem) {
        update(item.id, { name: `${uuidv7()}${extOf(item.name.trim()) || extOf(item.file.name).toLowerCase()}` });
    }

    function uploadOne(item: UploadItem): Promise<boolean> {
        const form = new FormData();
        form.append("file", item.file);
        if (uploadPrefix.trim()) form.append("prefix", uploadPrefix.trim());
        // Blank → keep the name the file was picked with (verbatim, not slugified).
        form.append("fileName", item.name.trim() || item.file.name);
        form.append("private", String(isPrivate));
        if (convertToWebp && isConvertible(item.file)) {
            form.append("convertToWebp", "true");
            form.append("quality", String(quality));
        }

        update(item.id, { status: "uploading", pct: 0, error: undefined });
        const handle = uploadWithProgress<UploadResult>(`/admin/storage/buckets/${publicId}/objects/upload`, form, (pct) =>
            update(item.id, { pct }),
        );
        cancelers.current.set(item.id, handle.cancel);
        return handle.promise
            .then((result) => {
                update(item.id, { status: "done", pct: 100, result });
                return true;
            })
            .catch((err) => {
                update(item.id, { status: "error", error: err instanceof Error ? err.message : "Upload failed" });
                return false;
            })
            .finally(() => cancelers.current.delete(item.id));
    }

    async function start() {
        const queue = [...pending];
        const total = queue.length;
        if (total === 0) return;
        setRunning(true);
        let ok = 0;
        const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
            for (let item = queue.shift(); item; item = queue.shift()) {
                if (await uploadOne(item)) ok++;
            }
        });
        await Promise.all(workers);
        setRunning(false);
        onUploaded();
        if (ok === total) toastSuccess(`Uploaded ${ok} file(s)`);
        else toastError(`${total - ok} of ${total} file(s) failed`);
    }

    return (
        <>
            {/* Drop zone */}
            <div
                onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    addFiles(e.dataTransfer.files);
                }}
                onClick={() => inputRef.current?.click()}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
                    dragging ? "border-indigo-400 bg-indigo-50/60" : "border-gray-200 hover:border-indigo-300 hover:bg-gray-50"
                }`}
            >
                <Upload size={28} className={dragging ? "text-indigo-500" : "text-gray-400"} />
                <p className="mt-2 text-sm font-medium text-gray-700">
                    Drag &amp; drop files here or <span className="text-indigo-600 underline">browse</span>
                </p>
                <p className="mt-1 text-xs text-gray-400">Pick as many files as you like — they upload {CONCURRENCY} at a time.</p>
                <input
                    ref={inputRef}
                    type="file"
                    multiple
                    hidden
                    onChange={(e) => {
                        addFiles(e.target.files);
                        e.target.value = ""; // allow re-picking the same file
                    }}
                />
            </div>

            <div>
                <label className="mb-1.5 block text-xs font-medium text-gray-700">
                    Folder <span className="font-normal text-gray-400">sub-folders are created automatically; blank = root</span>
                </label>
                <input
                    className={inputCls}
                    value={uploadPrefix}
                    onChange={(e) => setUploadPrefix(e.target.value)}
                    placeholder="e.g. banners/2026"
                    disabled={running}
                />
            </div>

            <div className="space-y-2 rounded-xl border border-gray-100 bg-gray-50/60 p-3">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} disabled={running} />
                    Private objects <span className="text-xs text-gray-400">(returns presigned, expiring URLs)</span>
                </label>
                <label className={`flex items-start gap-2 text-sm ${anyConvertible || items.length === 0 ? "text-gray-700" : "text-gray-400"}`}>
                    <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={convertToWebp}
                        onChange={(e) => setConvertToWebp(e.target.checked)}
                        disabled={running || (items.length > 0 && !anyConvertible)}
                    />
                    <span>
                        Convert images to WebP
                        <span className="block text-xs text-gray-400">
                            {items.length > 0 && !anyConvertible
                                ? "Nothing in this selection can be converted — SVG, GIF and non-image files are always left untouched."
                                : "Only JPG/PNG/WebP/AVIF/TIFF images are converted; everything else uploads as-is."}
                        </span>
                    </span>
                </label>
                {convertToWebp && anyConvertible && (
                    <div className="flex items-center gap-2 pl-6 text-sm text-gray-600">
                        <span>Quality</span>
                        <input
                            type="range"
                            min={1}
                            max={100}
                            value={quality}
                            onChange={(e) => setQuality(Number(e.target.value))}
                            className="flex-1"
                            disabled={running}
                        />
                        <span className="w-8 text-right font-medium">{quality}</span>
                    </div>
                )}
            </div>

            {items.length > 0 && (
                <div className="rounded-xl border border-gray-200">
                    <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-3 py-2">
                        <p className="text-sm font-semibold text-gray-800">
                            Selected files ({items.length})
                            {doneCount > 0 && <span className="ml-1 font-normal text-gray-400">· {doneCount} uploaded</span>}
                        </p>
                        <div className="flex items-center gap-1.5">
                            <button
                                onClick={() => items.filter((i) => i.status !== "done").forEach(hashName)}
                                disabled={running}
                                title="Give every file a UUID v7 name (extensions kept)"
                                className="flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                            >
                                <Hash size={12} /> UUID all
                            </button>
                            {doneCount > 0 && (
                                <button
                                    onClick={() => items.filter((i) => i.status === "done").forEach((i) => remove(i.id))}
                                    disabled={running}
                                    className="rounded-lg border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                                >
                                    Clear uploaded
                                </button>
                            )}
                        </div>
                    </div>
                    <ul className="max-h-[42vh] divide-y divide-gray-50 overflow-y-auto">
                        {items.map((item) => {
                            const locked = item.status === "uploading" || item.status === "done" || running;
                            const saveAs = finalName(item, convertToWebp);
                            return (
                                <li key={item.id} className="flex gap-3 px-3 py-2.5">
                                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100">
                                        {item.previewUrl ? (
                                            <img src={item.previewUrl} alt="" className="h-full w-full object-cover" />
                                        ) : (
                                            <FileIcon size={18} className="text-gray-400" />
                                        )}
                                    </div>
                                    <div className="min-w-0 flex-1 space-y-1.5">
                                        <div className="flex items-baseline gap-2">
                                            <p className="truncate text-sm font-medium text-gray-800" title={item.file.name}>
                                                {item.file.name}
                                            </p>
                                            <span className="shrink-0 text-xs text-gray-400">{formatBytes(item.file.size)}</span>
                                        </div>
                                        {item.status === "done" && item.result ? (
                                            <div className="flex items-center gap-1.5">
                                                <code className="min-w-0 flex-1 truncate rounded bg-gray-50 px-2 py-1 font-mono text-xs text-gray-600" title={item.result.key}>
                                                    {item.result.key}
                                                </code>
                                                <CopyButton value={item.result.url} label={item.result.presigned ? "Copy presigned URL" : "Copy URL"} />
                                                <CopyButton value={item.result.key} label="Copy path" />
                                            </div>
                                        ) : (
                                            <>
                                                <div className="flex gap-1.5">
                                                    <input
                                                        className={`${inputCls} h-8 text-xs`}
                                                        value={item.name}
                                                        onChange={(e) => update(item.id, { name: e.target.value })}
                                                        placeholder={`Rename (optional) — keeps "${item.file.name}"`}
                                                        disabled={locked}
                                                    />
                                                    <button
                                                        onClick={() => hashName(item)}
                                                        disabled={locked}
                                                        title="Generate a UUID v7 file name"
                                                        className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-gray-200 px-2 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                                                    >
                                                        <Hash size={12} /> UUID
                                                    </button>
                                                    {item.name && (
                                                        <button
                                                            onClick={() => update(item.id, { name: "" })}
                                                            disabled={locked}
                                                            title="Reset to the original name"
                                                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50"
                                                        >
                                                            <RotateCcw size={12} />
                                                        </button>
                                                    )}
                                                </div>
                                                {saveAs !== item.file.name && (
                                                    <p className="truncate text-[11px] text-gray-400" title={saveAs}>
                                                        Saved as <code className="font-mono">{saveAs}</code>
                                                    </p>
                                                )}
                                                {item.status === "uploading" && <ProgressBar value={item.pct} tone="emerald" />}
                                                {item.status === "error" && <p className="text-xs text-red-600">{item.error}</p>}
                                            </>
                                        )}
                                    </div>
                                    <div className="flex shrink-0 items-start gap-1 pt-0.5">
                                        <StatusBadge status={item.status} pct={item.pct} />
                                        <button
                                            onClick={() => (item.status === "uploading" ? cancelers.current.get(item.id)?.() : remove(item.id))}
                                            title={item.status === "uploading" ? "Cancel" : "Remove"}
                                            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                                        >
                                            <X size={14} />
                                        </button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}

            <div className="flex gap-2 pt-1">
                <button onClick={onClose} className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
                    Close
                </button>
                <button
                    onClick={start}
                    disabled={pending.length === 0 || running}
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                    {running ? <Spinner size="sm" /> : <Upload size={15} />}
                    Upload {pending.length} file{pending.length === 1 ? "" : "s"}
                </button>
            </div>
        </>
    );
}

function StatusBadge({ status, pct }: { status: ItemStatus; pct: number }) {
    if (status === "done") return <CheckCircle2 size={16} className="mt-0.5 text-emerald-500" />;
    if (status === "error") return <XCircle size={16} className="mt-0.5 text-red-500" />;
    if (status === "uploading")
        return <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-600">{pct}%</span>;
    return <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">Ready</span>;
}

interface FolderProgress {
    total: number;
    done: number;
    failed: { path: string; error: string }[];
    current: string;
    currentPct: number;
    finished: boolean;
    cancelled: boolean;
}

/** Upload a whole local folder verbatim (names, extensions and sub-folders preserved; overwrites). */
function FolderTab({ publicId, uploadPrefix, setUploadPrefix, isPrivate, setIsPrivate, onClose, onUploaded }: TabProps) {
    const [folderFiles, setFolderFiles] = useState<File[]>([]);
    const [progress, setProgress] = useState<FolderProgress | null>(null);
    const cancelRef = useRef(false);

    async function start() {
        if (folderFiles.length === 0) return;
        cancelRef.current = false;
        const failed: { path: string; error: string }[] = [];
        setProgress({ total: folderFiles.length, done: 0, failed: [], current: "", currentPct: 0, finished: false, cancelled: false });

        for (let i = 0; i < folderFiles.length; i++) {
            if (cancelRef.current) break;
            const f = folderFiles[i];
            const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
            const keyPath = [uploadPrefix.trim(), rel].filter(Boolean).join("/");

            const form = new FormData();
            form.append("file", f);
            form.append("keyPath", keyPath); // raw: preserve name/ext, overwrite, no processing
            form.append("private", String(isPrivate));

            setProgress((p) => p && { ...p, current: rel, currentPct: 0 });
            const handle = uploadWithProgress<UploadResult>(`/admin/storage/buckets/${publicId}/objects/upload`, form, (cp) =>
                setProgress((p) => p && { ...p, currentPct: cp }),
            );
            try {
                await handle.promise;
            } catch (err) {
                failed.push({ path: rel, error: err instanceof Error ? err.message : "failed" });
            }
            setProgress((p) => p && { ...p, done: i + 1, failed: [...failed] });
        }

        const cancelled = cancelRef.current;
        setProgress((p) => p && { ...p, finished: true, current: "", cancelled });
        onUploaded();
        if (cancelled) toastError("Folder upload cancelled");
        else if (failed.length === 0) toastSuccess(`Uploaded ${folderFiles.length} files`);
        else toastError(`${failed.length} of ${folderFiles.length} files failed`);
    }

    const running = progress !== null && !progress.finished;
    const root = folderFiles[0] ? (folderFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split("/")[0] : undefined;
    const pct = progress ? Math.round(((progress.done + progress.currentPct / 100) / progress.total) * 100) : 0;

    return (
        <>
            <input
                type="file"
                multiple
                ref={(el) => {
                    // webkitdirectory isn't a typed React attr; set it on the DOM node.
                    if (el) el.setAttribute("webkitdirectory", "");
                }}
                onChange={(e) => setFolderFiles(Array.from(e.target.files ?? []))}
                disabled={running}
                className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-600"
            />

            {folderFiles.length > 0 && (
                <p className="text-xs text-gray-500">
                    <strong>{folderFiles.length}</strong> file(s){root ? ` from “${root}”` : ""} — uploaded verbatim (names, extensions, and
                    subfolders preserved; overwrites existing).
                </p>
            )}

            <div>
                <label className="mb-1.5 block text-xs font-medium text-gray-700">
                    Destination folder <span className="font-normal text-gray-400">optional — prepended to each path</span>
                </label>
                <input className={inputCls} value={uploadPrefix} onChange={(e) => setUploadPrefix(e.target.value)} placeholder="e.g. backups/2026" disabled={running} />
            </div>

            <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} disabled={running} />
                Upload as private objects
            </label>

            {progress && (
                <div className="space-y-2 rounded-xl border border-gray-100 bg-gray-50/60 p-3">
                    <ProgressBar value={pct} tone={progress.cancelled ? "amber" : "emerald"} label={`${progress.done}/${progress.total} files`} />
                    {progress.current && (
                        <p className="truncate text-xs text-gray-500" title={progress.current}>
                            Uploading: {progress.current}
                        </p>
                    )}
                    {progress.finished && progress.failed.length > 0 && (
                        <div className="max-h-24 overflow-y-auto text-xs text-red-600">
                            {progress.failed.map((f) => (
                                <p key={f.path} className="truncate" title={`${f.path}: ${f.error}`}>
                                    ✗ {f.path}
                                </p>
                            ))}
                        </div>
                    )}
                    {progress.finished && progress.failed.length === 0 && !progress.cancelled && (
                        <p className="text-xs text-emerald-600">All files uploaded ✓</p>
                    )}
                </div>
            )}

            <div className="flex gap-2 pt-1">
                {progress?.finished ? (
                    <button onClick={onClose} className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
                        Close
                    </button>
                ) : (
                    <>
                        <button
                            onClick={() => (running ? (cancelRef.current = true) : onClose())}
                            className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                        >
                            {running ? "Cancel" : "Close"}
                        </button>
                        <button
                            onClick={start}
                            disabled={folderFiles.length === 0 || running}
                            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                            {running && <Spinner size="sm" />}
                            Upload folder
                        </button>
                    </>
                )}
            </div>
        </>
    );
}
