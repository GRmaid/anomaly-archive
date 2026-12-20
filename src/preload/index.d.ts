import type { AnarchiveApi } from "@shared/ipc"
declare global {
  interface Window {
    api: AnarchiveApi
  }
}
export {}
