/**
 * Load Monaco from the app bundle instead of @monaco-editor/react's default CDN,
 * so the editor works offline and on networks that block jsDelivr. Only the core
 * editor and the JSON language are included, to keep the chunk small.
 */
import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";

self.MonacoEnvironment = {
    getWorker(_id: string, label: string) {
        return label === "json" ? new JsonWorker() : new EditorWorker();
    },
};

loader.config({ monaco });
