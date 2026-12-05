import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";
import {
    Folder,
    FileIcon,
    FilePlus,
    Upload,
    Trash2,
    Copy,
    Files,
    Hash,
    Eye,
    FileArchive,
    ChevronRight,
    HardDrive,
    Boxes,
    Database,
    Lock,
    Unlock,
    Link2 as LinkIcon,
    CheckSquare,
    CornerLeftUp,
    FolderInput,
    Pencil,
    X,
} from "lucide-react";
import type { BucketStats, BucketView, StorageListEntry, StorageListResult } from "@appszone/shared";
import { api } from "@/lib/api";
import { toastError, toastSuccess } from "@/lib/toast";
import { formatBytes, formatDate } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { RowMenu, type RowMenuItem } from "@/components/ui/RowMenu";
import { CopyButton } from "@/components/ui/CopyButton";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { ZipProgressModal } from "@/pages/storage/ZipProgressModal";
import { UploadModal } from "@/pages/storage/UploadModal";
import { MoveModal, RenameModal } from "@/pages/storage/MoveRenameModals";

/** Label + link + copy button, used for the upload result URLs. */
function UrlRow({ label, url }: { label: string; url: string }) {
    return (
        <div>
            <p className="mb-1 text-xs font-medium text-gray-500">{label}</p>
            <div className="flex items-start gap-2">
                <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="block min-w-0 flex-1 break-all rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-indigo-600"
                >
                    {url}
                </a>
                <CopyButton value={url} label="Copy URL" size="md" />
            </div>
        </div>
    );
}

interface ZipTarget {
    /** Folder to zip (and the base for paths inside the archive); "" = bucket root. */
    prefix: string;
    /** Zip only these files/folders instead of the whole prefix. */
    keys?: string[];
    title: string;
}

/** Live listing page size; larger folders get a "Load more" button. */
const PAGE_SIZE = 500;

const cleanPath = (p: string) =>
    p
        .split("/")
        .map((s) => s.trim())
        .filter(Boolean)
        .join("/");

/* ── URL builders (mirror the API's objects.service) ─────────────── */
function encodeKey(key: string): string {
    return key.split("/").map(encodeURIComponent).join("/");
}
function buildEndpointUrl(bucket: BucketView, key: string): string {
    const enc = encodeKey(key);
    if (bucket.endpoint) {
        const base = bucket.endpoint.replace(/\/+$/, "");
        return bucket.forcePathStyle ? `${base}/${bucket.bucketName}/${enc}` : `${base}/${enc}`;
    }
    const region = bucket.region && bucket.region !== "auto" ? `.${bucket.region}` : "";
    return `https://${bucket.bucketName}.s3${region}.amazonaws.com/${enc}`;
}
function buildPublicUrl(bucket: BucketView, key: string): string {
    if (bucket.publicBaseUrl) return `${bucket.publicBaseUrl.replace(/\/+$/, "")}/${encodeKey(key)}`;
    return buildEndpointUrl(bucket, key);
}
/** True if `key` (file or folder, trailing slash tolerated) falls under any locked folder prefix. */
function isPathLocked(key: string, lockedPrefixes: string[]): boolean {
    const k = key.replace(/\/+$/, "");
    return lockedPrefixes.some((p) => k === p || k.startsWith(`${p}/`));
}
function isImageName(name: string): boolean {
    return /\.(jpe?g|png|gif|bmp|tiff?|avif|webp)$/i.test(name);
}
/** Quick client-side slug preview (lowercase, dashes) — a helper the user can trigger, never forced. */
function slugifyFileName(name: string): string {
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
    const slug = base
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return `${slug || "file"}${ext}`;
}
async function copyToClipboard(value: string, label: string) {
    try {
        await navigator.clipboard.writeText(value);
        toastSuccess(`${label} copied`);
    } catch {
        toastError("Copy failed — select text manually");
    }
}

/** Popup showing an object's URLs (public/CDN, provider endpoint, and a fresh presigned link). */
function ObjectLinksModal({
    bucket,
    publicId,
    entry,
    onClose,
}: {
    bucket: BucketView;
    publicId: string;
    entry: StorageListEntry;
    onClose: () => void;
}) {
    const [presigned, setPresigned] = useState<string | null>(null);
    const publicUrl = buildPublicUrl(bucket, entry.key);
    const endpointUrl = buildEndpointUrl(bucket, entry.key);

    useEffect(() => {
        let cancelled = false;
        api<{ url: string }>(
            `/admin/storage/buckets/${publicId}/objects/presign?key=${encodeURIComponent(entry.key)}&expiresIn=3600`
        )
            .then((r) => !cancelled && setPresigned(r.url))
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [publicId, entry.key]);

    return (
        <Modal isOpen onClose={onClose} title="Object links" size="md">
            <div className="space-y-3">
                <div className="rounded-xl border border-gray-100 bg-gray-50/70 px-3 py-2 text-sm text-gray-700">
                    <code className="font-mono text-xs">{entry.key}</code>
                </div>
                <UrlRow label={bucket.publicBaseUrl ? "Public URL (custom domain)" : "Public URL"} url={publicUrl} />
                {endpointUrl !== publicUrl && <UrlRow label="Provider endpoint URL" url={endpointUrl} />}
                {presigned ? (
                    <UrlRow label="Presigned URL (temporary, ~1h)" url={presigned} />
                ) : (
                    <div className="flex items-center gap-2 text-xs text-gray-400">
                        <Spinner size="sm" /> Generating presigned URL…
                    </div>
                )}
                <p className="text-[11px] leading-relaxed text-gray-400">
                    Public/endpoint URLs work only if the object (or bucket policy) allows public read. The presigned URL
                    always opens the file but expires.
                </p>
                <button
                    onClick={onClose}
                    className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                    Done
                </button>
            </div>
        </Modal>
    );
}

const inputCls =
    "h-9 w-full rounded-lg border border-gray-200 px-3 text-sm placeholder-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100";

interface CopyOptions {
    destPrefix: string;
    newName?: string;
    convertToWebp?: boolean;
    quality?: number;
}

/** Copy-with-options popup: destination folder (root-relative or nested under the current folder), rename, WebP conversion. */
function CopyModal({
    entry,
    currentFolder,
    busy,
    onClose,
    onConfirm,
}: {
    entry: StorageListEntry;
    currentFolder: string;
    busy: boolean;
    onClose: () => void;
    onConfirm: (opts: CopyOptions) => void;
}) {
    const [fromRoot, setFromRoot] = useState(false);
    const [folderPath, setFolderPath] = useState("");
    const [newName, setNewName] = useState("");
    const [convertToWebp, setConvertToWebp] = useState(false);
    const [quality, setQuality] = useState(80);

    const canConvert = isImageName(entry.name);
    const destPrefix = fromRoot
        ? folderPath.trim()
        : [currentFolder, folderPath.trim()].filter(Boolean).join("/");

    return (
        <Modal isOpen onClose={onClose} title="Copy file" size="md">
            <div className="space-y-4">
                <div className="rounded-xl border border-gray-100 bg-gray-50/70 px-3 py-2 text-sm text-gray-700">
                    <code className="font-mono text-xs">{entry.key}</code>
                </div>

                <label className="flex items-center gap-2 text-sm text-gray-600">
                    <input type="checkbox" checked={fromRoot} onChange={(e) => setFromRoot(e.target.checked)} />
                    Destination path is from bucket root
                </label>

                <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-700">
                        Destination folder{" "}
                        <span className="font-normal text-gray-400">
                            {fromRoot
                                ? "optional — absolute path from root, blank = root"
                                : `optional — nested under "${currentFolder || "root"}"`}
                        </span>
                    </label>
                    <input
                        className={inputCls}
                        value={folderPath}
                        onChange={(e) => setFolderPath(e.target.value)}
                        placeholder={fromRoot ? "documents/archive" : "archive"}
                    />
                    <p className="mt-1 truncate text-[11px] text-gray-400" title={destPrefix}>
                        Resolves to: <code>{destPrefix || "(bucket root)"}</code>
                    </p>
                </div>

                <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-700">
                        New file name <span className="font-normal text-gray-400">optional — keeps "{entry.name}" (with a -copy suffix) if blank</span>
                    </label>
                    <input className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="renamed-file" />
                </div>

                {canConvert && (
                    <div className="space-y-2 rounded-xl border border-gray-100 bg-gray-50/60 p-3">
                        <label className="flex items-center gap-2 text-sm text-gray-600">
                            <input type="checkbox" checked={convertToWebp} onChange={(e) => setConvertToWebp(e.target.checked)} /> Convert copy to WebP
                        </label>
                        {convertToWebp && (
                            <div className="flex items-center gap-2 text-sm text-gray-600">
                                <span>Quality</span>
                                <input type="range" min={1} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="flex-1" />
                                <span className="w-8 text-right font-medium">{quality}</span>
                            </div>
                        )}
                    </div>
                )}

                <div className="flex gap-2 pt-1">
                    <button onClick={onClose} disabled={busy} className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                        Cancel
                    </button>
                    <button
                        onClick={() => onConfirm({ destPrefix, newName: newName.trim() || undefined, convertToWebp: canConvert && convertToWebp, quality })}
                        disabled={busy}
                        className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                        {busy && <Spinner size="sm" />}
                        Copy
                    </button>
                </div>
            </div>
        </Modal>
    );
}

/** Re-authentication popup shown before removing a folder's delete-protection. */
function UnlockModal({
    prefix,
    busy,
    onClose,
    onConfirm,
}: {
    prefix: string;
    busy: boolean;
    onClose: () => void;
    onConfirm: (password: string) => void;
}) {
    const [password, setPassword] = useState("");
    return (
        <Modal isOpen onClose={onClose} title="Unlock folder" size="sm">
            <div className="space-y-4">
                <p className="text-sm text-gray-600">
                    Removing delete-protection from <strong>{prefix}</strong> requires the admin password.
                </p>
                <PasswordInput value={password} onChange={setPassword} placeholder="Admin password" />
                <div className="flex gap-2 pt-1">
                    <button onClick={onClose} disabled={busy} className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                        Cancel
                    </button>
                    <button
                        onClick={() => onConfirm(password)}
                        disabled={busy || !password}
                        className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                        {busy && <Spinner size="sm" />}
                        Unlock
                    </button>
                </div>
            </div>
        </Modal>
    );
}

/** Create a file at an exact name, with optional text content — Slugify is a one-click helper, never enforced. */
function CreateFileModal({
    folder,
    busy,
    onClose,
    onCreate,
}: {
    folder: string;
    busy: boolean;
    onClose: () => void;
    onCreate: (name: string, content: string) => void;
}) {
    const [name, setName] = useState("");
    const [content, setContent] = useState("");
    return (
        <Modal isOpen onClose={onClose} title="Create file" size="md">
            <div className="space-y-4">
                <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-700">
                        File name <span className="font-normal text-gray-400">with extension, e.g. "notes.txt"</span>
                    </label>
                    <div className="flex gap-2">
                        <input
                            autoFocus
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="My Notes (draft).txt"
                            className="h-9 w-full rounded-lg border border-gray-200 px-3 text-sm placeholder-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                        />
                        <button
                            type="button"
                            onClick={() => setName((n) => slugifyFileName(n))}
                            disabled={!name.trim()}
                            title="Convert to a URL-safe slug (optional — not required)"
                            className="shrink-0 rounded-lg border border-gray-200 px-3 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                        >
                            Slugify
                        </button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-gray-400">
                        Creates a file in <code className="font-mono">{folder || "root"}</code>. Spaces and special
                        characters are fine — Slugify is just a shortcut if you want a clean name.
                    </p>
                </div>
                <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-700">
                        Content <span className="font-normal text-gray-400">optional — leave blank for an empty file</span>
                    </label>
                    <textarea
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        placeholder="Type the file's contents…"
                        rows={10}
                        className="w-full resize-y rounded-lg border border-gray-200 px-3 py-2 font-mono text-xs placeholder-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                </div>
                <div className="flex gap-2 pt-1">
                    <button onClick={onClose} disabled={busy} className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                        Cancel
                    </button>
                    <button
                        onClick={() => onCreate(name.trim(), content)}
                        disabled={busy || !name.trim()}
                        className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                        {busy && <Spinner size="sm" />}
                        Create
                    </button>
                </div>
            </div>
        </Modal>
    );
}

export function BucketDetail() {
    const { publicId = "" } = useParams();
    // The current folder lives in the URL (?path=a/b) so every folder visit is a history
    // entry: the browser's and the header's back/forward buttons walk the folder trail.
    const [searchParams, setSearchParams] = useSearchParams();
    const prefix = cleanPath(searchParams.get("path") ?? "");
    const setPrefix = useCallback(
        (next: string) => {
            const clean = cleanPath(next);
            setSearchParams(clean ? { path: clean } : {});
        },
        [setSearchParams],
    );

    const [bucket, setBucket] = useState<BucketView | null>(null);
    const [stats, setStats] = useState<BucketStats | null>(null);
    const [statsLoading, setStatsLoading] = useState(true);
    const [listing, setListing] = useState<StorageListResult | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);

    const [folderSizes, setFolderSizes] = useState<Record<string, number | null>>({});
    const [linkEntry, setLinkEntry] = useState<StorageListEntry | null>(null);
    const [uploadOpen, setUploadOpen] = useState(false);
    const [createFileOpen, setCreateFileOpen] = useState(false);
    const [creatingFile, setCreatingFile] = useState(false);
    const [zipTarget, setZipTarget] = useState<ZipTarget | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<StorageListEntry[] | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const [copyEntry, setCopyEntry] = useState<StorageListEntry | null>(null);
    const [copying, setCopying] = useState(false);
    const [unlockTarget, setUnlockTarget] = useState<string | null>(null); // prefix pending unlock
    const [unlocking, setUnlocking] = useState(false);
    const [moveTarget, setMoveTarget] = useState<StorageListEntry[] | null>(null);
    const [moving, setMoving] = useState(false);
    const [renameEntry, setRenameEntry] = useState<StorageListEntry | null>(null);
    const [renaming, setRenaming] = useState(false);

    // Selection (keys of the checked rows). Any selection puts the table in selection mode.
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const selectionMode = selected.size > 0;

    const loadBucket = useCallback(async () => {
        try {
            // The list endpoint is paginated; fetch this bucket's row via search.
            const res = await api<{ data: BucketView[] }>(
                `/admin/storage/buckets?search=${encodeURIComponent(publicId)}&limit=50`,
            );
            const found = res.data.find((b) => b.publicId === publicId) ?? null;
            setBucket(found);
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not load bucket");
        }
    }, [publicId]);

    const loadStats = useCallback(async () => {
        setStatsLoading(true);
        try {
            setStats(await api<BucketStats>(`/admin/storage/buckets/${publicId}/stats`));
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not load stats");
        } finally {
            setStatsLoading(false);
        }
    }, [publicId]);

    const fetchPage = useCallback(
        (token?: string) => {
            const qp = new URLSearchParams({ source: "live", limit: String(PAGE_SIZE) });
            if (prefix) qp.set("prefix", prefix);
            if (token) qp.set("token", token);
            return api<StorageListResult>(`/admin/storage/buckets/${publicId}/objects?${qp.toString()}`);
        },
        [publicId, prefix],
    );

    const loadListing = useCallback(async () => {
        setLoading(true);
        try {
            setListing(await fetchPage());
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not list objects");
        } finally {
            setLoading(false);
        }
    }, [fetchPage]);

    /** Append the next page of a large folder. */
    async function loadMore() {
        if (!listing?.nextToken) return;
        setLoadingMore(true);
        try {
            const next = await fetchPage(listing.nextToken);
            setListing((prev) =>
                prev ? { ...next, entries: [...prev.entries, ...next.entries.filter((e) => !prev.entries.some((p) => p.key === e.key))] } : next,
            );
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not load more");
        } finally {
            setLoadingMore(false);
        }
    }

    useEffect(() => {
        loadBucket();
        loadStats();
    }, [loadBucket, loadStats]);

    useEffect(() => {
        loadListing();
        setSelected(new Set()); // a selection never carries over to another folder
    }, [loadListing]);

    // Esc leaves selection mode.
    useEffect(() => {
        if (!selectionMode) return;
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelected(new Set());
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [selectionMode]);

    // Compute each visible folder's size in the background via the stats endpoint.
    useEffect(() => {
        const folders = listing?.entries.filter((e) => e.type === "folder") ?? [];
        if (folders.length === 0) return;
        let cancelled = false;
        setFolderSizes(Object.fromEntries(folders.map((f) => [f.key, null])));
        folders.forEach(async (f) => {
            try {
                const stats = await api<BucketStats>(
                    `/admin/storage/buckets/${publicId}/stats?prefix=${encodeURIComponent(f.key)}`,
                );
                if (!cancelled) setFolderSizes((prev) => ({ ...prev, [f.key]: stats.totalSize }));
            } catch {
                if (!cancelled) setFolderSizes((prev) => ({ ...prev, [f.key]: -1 }));
            }
        });
        return () => {
            cancelled = true;
        };
    }, [listing, publicId]);

    function refreshAfterChange() {
        setSelected(new Set());
        loadListing();
        loadStats();
    }

    /* ── Selection ─────────────────────────────────────────── */
    const entries = listing?.entries ?? [];
    const allSelected = entries.length > 0 && entries.every((e) => selected.has(e.key));
    const someSelected = selectionMode && !allSelected;
    const selectedEntries = entries.filter((e) => selected.has(e.key));

    function toggle(key: string) {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    }

    function toggleAll() {
        setSelected(allSelected ? new Set() : new Set(entries.map((e) => e.key)));
    }

    /* ── Actions ───────────────────────────────────────────── */
    async function confirmDelete() {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            // Folder keys end in "/" — the API deletes everything under them.
            const res = await api<{ deleted: number }>(`/admin/storage/buckets/${publicId}/objects`, {
                method: "DELETE",
                body: { keys: deleteTarget.map((e) => e.key) },
            });
            toastSuccess(`Deleted ${res?.deleted ?? deleteTarget.length} object(s)`);
            setDeleteTarget(null);
            refreshAfterChange();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Delete failed");
        } finally {
            setDeleting(false);
        }
    }

    async function confirmMove(destPrefix: string) {
        if (!moveTarget) return;
        setMoving(true);
        try {
            const res = await api<{ moved: number }>(`/admin/storage/buckets/${publicId}/objects/move`, {
                method: "POST",
                body: { keys: moveTarget.map((e) => e.key), destPrefix },
            });
            toastSuccess(`Moved ${res?.moved ?? moveTarget.length} object(s) to ${destPrefix || "root"}`);
            setMoveTarget(null);
            refreshAfterChange();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Move failed");
        } finally {
            setMoving(false);
        }
    }

    async function confirmRename(newName: string) {
        if (!renameEntry) return;
        setRenaming(true);
        try {
            await api(`/admin/storage/buckets/${publicId}/objects/rename`, {
                method: "POST",
                body: { key: renameEntry.key, newName },
            });
            toastSuccess(`Renamed to "${newName}"`);
            setRenameEntry(null);
            refreshAfterChange();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Rename failed");
        } finally {
            setRenaming(false);
        }
    }

    /** Server-side copy the object into a chosen destination, optionally renamed / converted to WebP. */
    async function confirmCopy(opts: CopyOptions) {
        if (!copyEntry) return;
        setCopying(true);
        try {
            await api(`/admin/storage/buckets/${publicId}/objects/copy`, {
                method: "POST",
                body: {
                    sourceKey: copyEntry.key,
                    destPrefix: opts.destPrefix,
                    newName: opts.newName,
                    convertToWebp: opts.convertToWebp,
                    quality: opts.quality,
                },
            });
            toastSuccess("Copied");
            setCopyEntry(null);
            loadListing();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Copy failed");
        } finally {
            setCopying(false);
        }
    }

    /** Create a file at the exact typed name (no forced slugify), with optional text content, in the current folder. */
    async function createFile(name: string, content: string) {
        setCreatingFile(true);
        try {
            await api(`/admin/storage/buckets/${publicId}/objects/create-file`, {
                method: "POST",
                body: { prefix, name, content: content || undefined },
            });
            toastSuccess(`"${name}" created`);
            setCreateFileOpen(false);
            loadListing();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not create file");
        } finally {
            setCreatingFile(false);
        }
    }

    async function previewFile(entry: StorageListEntry) {
        setBusyKey(entry.key);
        try {
            const { url } = await api<{ url: string }>(
                `/admin/storage/buckets/${publicId}/objects/presign?key=${encodeURIComponent(entry.key)}&expiresIn=600`,
            );
            window.open(url, "_blank");
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not open file");
        } finally {
            setBusyKey(null);
        }
    }

    /** Delete-protect a folder. Free/idempotent — no confirmation needed. */
    async function lockFolder(entry: StorageListEntry) {
        const folderPrefix = entry.key.replace(/\/+$/, "");
        setBusyKey(entry.key);
        try {
            await api(`/admin/storage/buckets/${publicId}/lock`, { method: "POST", body: { prefix: folderPrefix } });
            toastSuccess(`Locked "${folderPrefix}"`);
            loadBucket();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Lock failed");
        } finally {
            setBusyKey(null);
        }
    }

    async function confirmUnlock(password: string) {
        if (!unlockTarget) return;
        setUnlocking(true);
        try {
            await api(`/admin/storage/buckets/${publicId}/unlock`, {
                method: "POST",
                body: { prefix: unlockTarget, password },
            });
            toastSuccess(`Unlocked "${unlockTarget}"`);
            setUnlockTarget(null);
            loadBucket();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Unlock failed — check the password");
        } finally {
            setUnlocking(false);
        }
    }

    const crumbs = prefix ? prefix.split("/") : [];
    const lockedPrefixes = bucket?.lockedPrefixes ?? [];
    const selectionLocked = selectedEntries.some((e) => isPathLocked(e.key, lockedPrefixes));
    const parentPrefix = crumbs.slice(0, -1).join("/");

    function rowMenu(entry: StorageListEntry): RowMenuItem[] {
        const folderPrefix = entry.key.replace(/\/+$/, "");
        const locked = isPathLocked(entry.key, lockedPrefixes);
        const isLockedFolder = entry.type === "folder" && lockedPrefixes.includes(folderPrefix);
        const items: RowMenuItem[] = [];

        if (entry.type === "folder") {
            items.push({
                key: "open",
                label: "Open folder",
                icon: Folder,
                onClick: () => setPrefix(folderPrefix),
            });
            items.push({
                key: "zip",
                label: "Download this folder as ZIP",
                icon: FileArchive,
                onClick: () => setZipTarget({ prefix: folderPrefix, title: `Download "${entry.name}" as ZIP` }),
            });
        } else {
            items.push({
                key: "preview",
                label: "Preview / download",
                icon: Eye,
                loading: busyKey === entry.key,
                onClick: () => previewFile(entry),
            });
        }
        items.push({ key: "select", label: selected.has(entry.key) ? "Deselect" : "Select", icon: CheckSquare, onClick: () => toggle(entry.key) });
        items.push({
            key: "rename",
            label: "Rename",
            icon: Pencil,
            disabled: locked,
            disabledReason: "Locked — unlock the folder to rename",
            onClick: () => setRenameEntry(entry),
        });
        items.push({
            key: "move",
            label: "Move to…",
            icon: FolderInput,
            disabled: locked,
            disabledReason: "Locked — unlock the folder to move",
            onClick: () => setMoveTarget([entry]),
        });
        items.push({ key: "copy-path", label: "Copy path", icon: Copy, onClick: () => copyToClipboard(entry.key, "Path") });
        if (bucket) {
            items.push({
                key: "copy-bucket-id",
                label: "Copy bucket ID",
                icon: Hash,
                onClick: () => copyToClipboard(bucket.publicId, "Bucket ID"),
            });
        }
        if (entry.type === "file" && bucket) {
            items.push({
                key: "copy-url",
                label: "Copy public URL",
                icon: LinkIcon,
                onClick: () => copyToClipboard(buildPublicUrl(bucket, entry.key), "URL"),
            });
            items.push({ key: "links", label: "Get links", icon: LinkIcon, onClick: () => setLinkEntry(entry) });
            items.push({ key: "copy-file", label: "Copy…", icon: Files, onClick: () => setCopyEntry(entry) });
        }
        if (entry.type === "folder") {
            items.push(
                isLockedFolder
                    ? { key: "unlock", label: "Unlock folder", icon: Unlock, onClick: () => setUnlockTarget(folderPrefix) }
                    : {
                          key: "lock",
                          label: "Lock folder (disable delete)",
                          icon: Lock,
                          loading: busyKey === entry.key,
                          onClick: () => lockFolder(entry),
                      },
            );
        }
        items.push({
            key: "delete",
            label: "Delete",
            icon: Trash2,
            tone: "danger",
            disabled: locked,
            disabledReason: "Locked — unlock the folder to delete",
            onClick: () => setDeleteTarget([entry]),
        });
        return items;
    }

    const thCls = "sticky top-0 z-10 border-b border-gray-100 bg-gray-50 px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-400";
    const deleteFolders = deleteTarget?.filter((e) => e.type === "folder").length ?? 0;

    return (
        <>
            <PageHeader
                title={bucket?.name ?? publicId}
                description={
                    bucket ? `${bucket.provider.toUpperCase()} · ${bucket.bucketName} · ${bucket.publicId}` : "Loading…"
                }
                breadcrumb={[
                    { label: "Storage" },
                    { label: "Buckets" },
                    { label: bucket?.name ?? publicId, active: true },
                ]}
                onRefresh={() => {
                    loadListing();
                    loadStats();
                }}
                refreshing={loading || statsLoading}
            />

            {/* Stats */}
            <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard
                    icon={Boxes}
                    label="Objects"
                    value={statsLoading ? "…" : (stats?.objectCount ?? 0).toLocaleString()}
                    tone="indigo"
                />
                <StatCard
                    icon={HardDrive}
                    label="Total size"
                    value={statsLoading ? "…" : formatBytes(stats?.totalSize ?? 0)}
                    tone="emerald"
                />
                <StatCard
                    icon={Database}
                    label="Provider"
                    value={bucket?.provider?.toUpperCase() ?? "—"}
                    tone="violet"
                />
                <StatCard
                    icon={Boxes}
                    label="Status"
                    value={bucket?.isActive ? "Active" : "Disabled"}
                    tone={bucket?.isActive ? "emerald" : "amber"}
                />
            </div>

            {/* Browser toolbar — swaps to bulk actions while rows are selected */}
            {selectionMode ? (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 shadow-sm">
                    <div className="flex items-center gap-2 text-sm text-indigo-900">
                        <button
                            onClick={() => setSelected(new Set())}
                            title="Clear selection (Esc)"
                            className="rounded-lg p-1 text-indigo-500 hover:bg-indigo-100"
                        >
                            <X size={16} />
                        </button>
                        <span className="font-semibold">{selected.size} selected</span>
                        <button onClick={toggleAll} className="rounded px-1.5 py-0.5 text-xs font-medium text-indigo-600 hover:bg-indigo-100">
                            {allSelected ? "Deselect all" : `Select all ${entries.length}`}
                        </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <ToolbarButton
                            icon={FolderInput}
                            label="Move"
                            disabled={selectionLocked}
                            title={selectionLocked ? "Some items are in a locked folder" : "Move to another folder"}
                            onClick={() => setMoveTarget(selectedEntries)}
                        />
                        <ToolbarButton
                            icon={FileArchive}
                            label="Download ZIP"
                            onClick={() =>
                                setZipTarget({
                                    prefix,
                                    keys: selectedEntries.map((e) => e.key),
                                    title: `Download ${selectedEntries.length} item(s) as ZIP`,
                                })
                            }
                        />
                        <ToolbarButton
                            icon={Copy}
                            label="Copy paths"
                            onClick={() => copyToClipboard(selectedEntries.map((e) => e.key).join("\n"), `${selectedEntries.length} path(s)`)}
                        />
                        <ToolbarButton
                            icon={Trash2}
                            label="Delete"
                            tone="danger"
                            disabled={selectionLocked}
                            title={selectionLocked ? "Some items are in a locked folder" : "Delete selected"}
                            onClick={() => setDeleteTarget(selectedEntries)}
                        />
                    </div>
                </div>
            ) : (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
                    <div className="flex min-w-0 items-center gap-1 text-sm text-gray-600">
                        <button
                            onClick={() => setPrefix(parentPrefix)}
                            disabled={!prefix}
                            title="Up to the parent folder"
                            className="mr-1 flex h-7 w-7 items-center justify-center rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-40 disabled:hover:bg-transparent"
                        >
                            <CornerLeftUp size={14} />
                        </button>
                        <button onClick={() => setPrefix("")} className="rounded px-1.5 py-0.5 font-medium hover:bg-gray-100">
                            root
                        </button>
                        {crumbs.map((seg, i) => {
                            const path = crumbs.slice(0, i + 1).join("/");
                            return (
                                <span key={path} className="flex min-w-0 items-center gap-1">
                                    <ChevronRight size={13} className="shrink-0 text-gray-300" />
                                    <button
                                        onClick={() => setPrefix(path)}
                                        className={`truncate rounded px-1.5 py-0.5 hover:bg-gray-100 ${i === crumbs.length - 1 ? "font-medium text-gray-900" : ""}`}
                                    >
                                        {seg}
                                    </button>
                                </span>
                            );
                        })}
                    </div>
                    <div className="flex items-center gap-2">
                        <ToolbarButton
                            icon={FileArchive}
                            label={prefix ? "Download folder" : "Download bucket"}
                            onClick={() =>
                                setZipTarget({ prefix, title: prefix ? `Download "${prefix}" as ZIP` : "Download bucket as ZIP" })
                            }
                        />
                        <ToolbarButton icon={FilePlus} label="Create file" onClick={() => setCreateFileOpen(true)} />
                        <button
                            onClick={() => setUploadOpen(true)}
                            className="flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700 transition-colors"
                        >
                            <Upload size={15} /> Upload
                        </button>
                    </div>
                </div>
            )}

            {/* Listing */}
            <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm max-h-[min(63vh,600px)] overflow-y-auto">
                {loading ? (
                    <div className="flex items-center justify-center py-16">
                        <Spinner size="lg" />
                    </div>
                ) : entries.length === 0 ? (
                    <EmptyState icon={Folder} title="Empty folder" description="Upload files or pick another folder." />
                ) : (
                    <table className="w-full table-fixed text-sm">
                        <thead>
                            <tr>
                                <th className={`${thCls} w-12 pr-0`}>
                                    <Checkbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} title={allSelected ? "Deselect all" : "Select all"} />
                                </th>
                                <th className={thCls}>Name</th>
                                <th className={`${thCls} w-28`}>Size</th>
                                <th className={`${thCls} w-32`}>Modified</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                            {entries.map((entry) => {
                                const isSelected = selected.has(entry.key);
                                const folderPrefix = entry.key.replace(/\/+$/, "");
                                return (
                                    <tr
                                        key={entry.key}
                                        className={`group transition-colors ${isSelected ? "bg-indigo-50/60" : "hover:bg-gray-50/50"}`}
                                    >
                                        <td className="w-12 py-3 pl-4 pr-0">
                                            <span className={selectionMode || isSelected ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}>
                                                <Checkbox checked={isSelected} onChange={() => toggle(entry.key)} title={isSelected ? "Deselect" : "Select"} />
                                            </span>
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="flex items-center gap-1">
                                                <RowMenu items={rowMenu(entry)} align="left" />
                                                {entry.type === "folder" ? (
                                                    <button
                                                        // In selection mode a click toggles; otherwise it opens the folder.
                                                        onClick={() => (selectionMode ? toggle(entry.key) : setPrefix(folderPrefix))}
                                                        title={selectionMode ? `Select ${entry.name}` : `Open ${entry.name}`}
                                                        className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium text-gray-900 hover:text-indigo-600"
                                                    >
                                                        <Folder size={15} className="shrink-0 text-indigo-400" />
                                                        <span className="truncate">{entry.name}</span>
                                                        {isPathLocked(entry.key, lockedPrefixes) && <Lock size={12} className="shrink-0 text-amber-500" />}
                                                    </button>
                                                ) : (
                                                    <button
                                                        // Clicking a file selects it (entering selection mode).
                                                        onClick={() => toggle(entry.key)}
                                                        onDoubleClick={() => previewFile(entry)}
                                                        title={`${entry.name} — click to select, double-click to open`}
                                                        className="flex min-w-0 flex-1 items-center gap-2 text-left text-gray-700"
                                                    >
                                                        <FileIcon size={15} className="shrink-0 text-gray-400" />
                                                        <span className="truncate">{entry.name}</span>
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-gray-500 text-nowrap">
                                            {entry.type === "file"
                                                ? formatBytes(entry.size ?? 0)
                                                : folderSizes[entry.key] === undefined || folderSizes[entry.key] === null
                                                  ? "…"
                                                  : folderSizes[entry.key] === -1
                                                    ? "—"
                                                    : formatBytes(folderSizes[entry.key] as number)}
                                        </td>
                                        <td className="px-4 py-3 text-gray-500 text-nowrap">
                                            {entry.type === "file" ? formatDate(entry.lastModified) : "—"}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
                {!loading && listing?.nextToken && (
                    <div className="flex items-center justify-center gap-3 border-t border-gray-100 py-3 text-xs text-gray-500">
                        Showing {entries.length.toLocaleString()} items
                        <button
                            onClick={loadMore}
                            disabled={loadingMore}
                            className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        >
                            {loadingMore && <Spinner size="sm" />} Load more
                        </button>
                    </div>
                )}
            </div>

            {uploadOpen && (
                <UploadModal
                    publicId={publicId}
                    prefix={prefix}
                    onClose={() => setUploadOpen(false)}
                    onUploaded={() => {
                        loadListing();
                        loadStats();
                    }}
                />
            )}

            {createFileOpen && (
                <CreateFileModal
                    folder={prefix}
                    busy={creatingFile}
                    onClose={() => setCreateFileOpen(false)}
                    onCreate={createFile}
                />
            )}

            <ConfirmModal
                isOpen={!!deleteTarget}
                title={deleteTarget?.length === 1 ? (deleteTarget[0].type === "folder" ? "Delete folder" : "Delete file") : "Delete items"}
                message={
                    deleteTarget?.length === 1 ? (
                        <>
                            Permanently delete <strong>{deleteTarget[0].name}</strong>
                            {deleteTarget[0].type === "folder" ? " and everything inside it" : ""}? This cannot be undone.
                        </>
                    ) : (
                        <>
                            Permanently delete <strong>{deleteTarget?.length} items</strong>
                            {deleteFolders > 0 ? `, including ${deleteFolders} folder(s) and everything inside them` : ""}? This
                            cannot be undone.
                        </>
                    )
                }
                confirmLabel="Delete"
                busy={deleting}
                onConfirm={confirmDelete}
                onClose={() => setDeleteTarget(null)}
            />

            {zipTarget && (
                <ZipProgressModal
                    isOpen
                    bucketPublicId={publicId}
                    prefix={zipTarget.prefix || undefined}
                    keys={zipTarget.keys}
                    title={zipTarget.title}
                    onClose={() => setZipTarget(null)}
                />
            )}

            {moveTarget && (
                <MoveModal
                    publicId={publicId}
                    entries={moveTarget}
                    currentFolder={prefix}
                    busy={moving}
                    onClose={() => setMoveTarget(null)}
                    onConfirm={confirmMove}
                />
            )}

            {renameEntry && (
                <RenameModal entry={renameEntry} busy={renaming} onClose={() => setRenameEntry(null)} onConfirm={confirmRename} />
            )}

            {linkEntry && bucket && (
                <ObjectLinksModal
                    bucket={bucket}
                    publicId={publicId}
                    entry={linkEntry}
                    onClose={() => setLinkEntry(null)}
                />
            )}

            {copyEntry && (
                <CopyModal
                    entry={copyEntry}
                    currentFolder={prefix}
                    busy={copying}
                    onClose={() => setCopyEntry(null)}
                    onConfirm={confirmCopy}
                />
            )}

            {unlockTarget !== null && (
                <UnlockModal
                    prefix={unlockTarget}
                    busy={unlocking}
                    onClose={() => setUnlockTarget(null)}
                    onConfirm={confirmUnlock}
                />
            )}

            {!bucket && !loading && (
                <p className="mt-4 text-sm text-gray-400">
                    Bucket not found.{" "}
                    <Link to="/storage" className="text-indigo-600">
                        Back to buckets
                    </Link>
                </p>
            )}
        </>
    );
}

function ToolbarButton({
    icon: Icon,
    label,
    onClick,
    disabled,
    title,
    tone = "default",
}: {
    icon: typeof Boxes;
    label: string;
    onClick: () => void;
    disabled?: boolean;
    title?: string;
    tone?: "default" | "danger";
}) {
    const toneCls =
        tone === "danger"
            ? "border-red-200 bg-white text-red-600 hover:bg-red-50"
            : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50";
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            title={title}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${toneCls}`}
        >
            <Icon size={15} /> {label}
        </button>
    );
}

/** Native checkbox that also supports the "some selected" (indeterminate) state. */
function Checkbox({
    checked,
    indeterminate = false,
    onChange,
    title,
}: {
    checked: boolean;
    indeterminate?: boolean;
    onChange: () => void;
    title?: string;
}) {
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (ref.current) ref.current.indeterminate = indeterminate;
    }, [indeterminate]);
    return (
        <input
            ref={ref}
            type="checkbox"
            checked={checked}
            onChange={onChange}
            title={title}
            aria-label={title}
            className="h-4 w-4 cursor-pointer rounded border-gray-300 accent-indigo-600"
        />
    );
}

function StatCard({
    icon: Icon,
    label,
    value,
    tone,
}: {
    icon: typeof Boxes;
    label: string;
    value: string;
    tone: "indigo" | "emerald" | "violet" | "amber";
}) {
    const tones = {
        indigo: "bg-indigo-50 text-indigo-600",
        emerald: "bg-emerald-50 text-emerald-600",
        violet: "bg-violet-50 text-violet-600",
        amber: "bg-amber-50 text-amber-600",
    };
    return (
        <div className="rounded-2xl border border-gray-200 bg-white px-4 py-3.5 shadow-sm">
            <div className="flex items-center gap-2.5">
                <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}>
                    <Icon size={16} />
                </div>
                <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{label}</p>
                    <p className="text-lg font-semibold text-gray-900">{value}</p>
                </div>
            </div>
        </div>
    );
}
