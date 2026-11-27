import "server-only";
export { clientIdFromKey, getStorage, MAX_UPLOAD_BYTES, saveClientFile } from "@mibia/storage";
import { getStorage } from "@mibia/storage";

export const readFileByKey = (key: string) => getStorage().get(key);
export const deleteFileByKey = (key: string) => getStorage().delete(key);
