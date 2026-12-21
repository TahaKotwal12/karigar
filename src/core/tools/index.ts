import { askFollowupTool } from './askFollowup';
import { attemptCompletionTool } from './attemptCompletion';
import { createDocumentTool } from './createDocument';
import { editFileTool } from './editFile';
import { executeCommandTool } from './executeCommand';
import { listFilesTool } from './listFiles';
import { readFileTool } from './readFile';
import { ToolRegistry } from './registry';
import { searchFilesTool } from './searchFiles';
import { writeFileTool } from './writeFile';

/** A registry with every built-in tool. */
export function createToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of [
    readFileTool,
    listFilesTool,
    searchFilesTool,
    writeFileTool,
    editFileTool,
    createDocumentTool,
    executeCommandTool,
    askFollowupTool,
    attemptCompletionTool,
  ]) {
    registry.register(tool);
  }
  return registry;
}
