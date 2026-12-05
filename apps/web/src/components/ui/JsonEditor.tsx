import Editor from "@monaco-editor/react";
import "@/components/ui/monacoSetup";
import { Spinner } from "@/components/ui/Spinner";

/** Monaco editor in JSON mode. Load it with React.lazy — Monaco is a large chunk. */
export default function JsonEditor({
    value,
    onChange,
    height = 200,
    readOnly = false,
}: {
    value: string;
    onChange?: (value: string) => void;
    height?: number | string;
    readOnly?: boolean;
}) {
    return (
        <div className="overflow-hidden rounded-lg border border-gray-200">
            <Editor
                height={height}
                language="json"
                value={value}
                onChange={(v) => onChange?.(v ?? "")}
                loading={<Spinner size="sm" />}
                options={{
                    readOnly,
                    minimap: { enabled: false },
                    fontSize: 12,
                    lineNumbers: readOnly ? "off" : "on",
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: 2,
                    wordWrap: "on",
                    renderLineHighlight: readOnly ? "none" : "line",
                    folding: true,
                    padding: { top: 8, bottom: 8 },
                    scrollbar: { alwaysConsumeMouseWheel: false },
                }}
            />
        </div>
    );
}
