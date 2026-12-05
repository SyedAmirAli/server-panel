import { useEffect, useState } from "react";
import { ChevronRight, CornerLeftUp, Folder, FolderInput, Hash } from "lucide-react";
import type { StorageListEntry, StorageListResult } from "@appszone/shared";
import { api } from "@/lib/api";
import { uuidv7 } from "@/lib/uuid";
import { Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";

const inputCls =
    "h-9 w-full rounded-lg border border-gray-200 px-3 text-sm placeholder-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100";

const cleanPath = (p: string) =>
    p
        .split("/")
        .map((s) => s.trim())
        .filter(Boolean)
        .join("/");

/**
 * Pick a destination folder for the selected items: browse the bucket's folders
 * (or type a path — new folders are created by the move) and confirm.
 */
export function MoveModal({
    publicId,
    entries,
    currentFolder,
    busy,
    onClose,
    onConfirm,
}: {
    publicId: string;
    entries: StorageListEntry[];
    currentFolder: string;
    busy: boolean;
    onClose: () => void;
    onConfirm: (destPrefix: string) => void;
}) {
    const [path, setPath] = useState(currentFolder);
    const [folders, setFolders] = useState<StorageListEntry[]>([]);
    const [loading, setLoading] = useState(false);
    const browse = cleanPath(path);

    // Debounced listing of the sub-folders of whatever path is typed/picked.
    useEffect(() => {
        let cancelled = false;
        const t = setTimeout(async () => {
            setLoading(true);
            try {
                const qp = new URLSearchParams({ source: "live", limit: "1000" });
                if (browse) qp.set("prefix", browse);
                const res = await api<StorageListResult>(`/admin/storage/buckets/${publicId}/objects?${qp.toString()}`);
                if (!cancelled) setFolders(res.entries.filter((e) => e.type === "folder"));
            } catch {
                if (!cancelled) setFolders([]);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(t);
        };
    }, [publicId, browse]);

    const moving = new Set(entries.filter((e) => e.type === "folder").map((e) => cleanPath(e.key)));
    // A folder cannot go into itself or one of its own sub-folders.
    const intoItself = [...moving].some((f) => browse === f || browse.startsWith(`${f}/`));
    const crumbs = browse ? browse.split("/") : [];

    return (
        <Modal isOpen onClose={onClose} title={`Move ${entries.length} item${entries.length === 1 ? "" : "s"}`} size="md">
            <div className="space-y-3">
                <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-700">
                        Destination folder <span className="font-normal text-gray-400">from the bucket root — blank = root; new folders are created</span>
                    </label>
                    <input className={inputCls} value={path} onChange={(e) => setPath(e.target.value)} placeholder="(bucket root)" autoFocus />
                </div>

                <div className="rounded-xl border border-gray-200">
                    <div className="flex items-center gap-1 border-b border-gray-100 px-2 py-1.5 text-xs text-gray-600">
                        <button
                            onClick={() => setPath(crumbs.slice(0, -1).join("/"))}
                            disabled={!browse}
                            title="Up one folder"
                            className="rounded p-1 hover:bg-gray-100 disabled:opacity-40"
                        >
                            <CornerLeftUp size={13} />
                        </button>
                        <button onClick={() => setPath("")} className="rounded px-1.5 py-0.5 font-medium hover:bg-gray-100">
                            root
                        </button>
                        {crumbs.map((seg, i) => (
                            <span key={i} className="flex min-w-0 items-center gap-1">
                                <ChevronRight size={12} className="shrink-0 text-gray-300" />
                                <button onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))} className="truncate rounded px-1.5 py-0.5 hover:bg-gray-100">
                                    {seg}
                                </button>
                            </span>
                        ))}
                    </div>
                    <ul className="max-h-60 overflow-y-auto py-1">
                        {loading ? (
                            <li className="flex justify-center py-6">
                                <Spinner size="sm" />
                            </li>
                        ) : folders.length === 0 ? (
                            <li className="px-3 py-6 text-center text-xs text-gray-400">No sub-folders here — this folder will be used (or created).</li>
                        ) : (
                            folders.map((f) => {
                                const key = cleanPath(f.key);
                                const disabled = moving.has(key);
                                return (
                                    <li key={f.key}>
                                        <button
                                            onClick={() => setPath(key)}
                                            disabled={disabled}
                                            title={disabled ? "This folder is being moved" : `Open ${f.name}`}
                                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                                        >
                                            <Folder size={14} className="shrink-0 text-indigo-400" />
                                            <span className="truncate">{f.name}</span>
                                        </button>
                                    </li>
                                );
                            })
                        )}
                    </ul>
                </div>

                <p className="text-xs text-gray-500">
                    Moving to <code className="font-mono">{browse || "(bucket root)"}</code>
                    {intoItself && <span className="block text-red-600">A folder can’t be moved into itself.</span>}
                </p>

                <div className="flex gap-2 pt-1">
                    <button onClick={onClose} disabled={busy} className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                        Cancel
                    </button>
                    <button
                        onClick={() => onConfirm(browse)}
                        disabled={busy || intoItself || browse === cleanPath(currentFolder)}
                        className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                        {busy ? <Spinner size="sm" /> : <FolderInput size={15} />}
                        Move here
                    </button>
                </div>
            </div>
        </Modal>
    );
}

/** Rename a file (extension included, verbatim) or a folder in place. */
export function RenameModal({
    entry,
    busy,
    onClose,
    onConfirm,
}: {
    entry: StorageListEntry;
    busy: boolean;
    onClose: () => void;
    onConfirm: (newName: string) => void;
}) {
    const [name, setName] = useState(entry.name);
    const isFile = entry.type === "file";
    const dot = entry.name.lastIndexOf(".");
    const ext = isFile && dot > 0 ? entry.name.slice(dot) : "";
    const trimmed = name.trim();
    const invalid = !trimmed || trimmed.includes("/");

    return (
        <Modal isOpen onClose={onClose} title={isFile ? "Rename file" : "Rename folder"} size="md">
            <form
                className="space-y-4"
                onSubmit={(e) => {
                    e.preventDefault();
                    if (!invalid && trimmed !== entry.name) onConfirm(trimmed);
                }}
            >
                <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-700">
                        New name {isFile && <span className="font-normal text-gray-400">including the extension</span>}
                    </label>
                    <div className="flex gap-2">
                        <input
                            autoFocus
                            className={inputCls}
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            onFocus={(e) => {
                                // Pre-select the base name so typing keeps the extension.
                                if (ext) e.currentTarget.setSelectionRange(0, entry.name.length - ext.length);
                            }}
                        />
                        {isFile && (
                            <button
                                type="button"
                                onClick={() => setName(`${uuidv7()}${ext.toLowerCase()}`)}
                                title="Generate a UUID v7 file name"
                                className="flex shrink-0 items-center gap-1 rounded-lg border border-gray-200 px-3 text-sm font-medium text-gray-600 hover:bg-gray-50"
                            >
                                <Hash size={13} /> UUID
                            </button>
                        )}
                    </div>
                    {trimmed.includes("/") && <p className="mt-1 text-xs text-red-600">Names can’t contain “/” — use Move to change folders.</p>}
                    {!isFile && (
                        <p className="mt-1 text-[11px] text-gray-400">Every object inside the folder is copied to the new path, then the old copies are removed.</p>
                    )}
                </div>
                <div className="flex gap-2 pt-1">
                    <button type="button" onClick={onClose} disabled={busy} className="flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={busy || invalid || trimmed === entry.name}
                        className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                        {busy && <Spinner size="sm" />}
                        Rename
                    </button>
                </div>
            </form>
        </Modal>
    );
}
