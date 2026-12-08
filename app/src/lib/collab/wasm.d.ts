declare module "#lib/collab/wasm/collab_wasm.js" {
  export class WasmCollabDoc {
    constructor(role: string);
    static from_note_json(note_json: string, role: string): WasmCollabDoc;
    set_role(role: string): void;
    apply_local_change(change_json: string): Uint8Array;
    replace_note(note_json: string): Uint8Array;
    apply_remote_update(update: Uint8Array, base_state_json: string): string;
    to_note_json(base_state_json: string): string;
    encode_state_vector(): Uint8Array;
    encode_diff(remote_sv: Uint8Array): Uint8Array;
    encode_full_state(): Uint8Array;
    encode_full_state_b64(): string;
    free(): void;
  }
  export function decode_room_ticket(raw: string): string;
  export function encode_room_ticket(ticket_json: string): string;
  export function decode_share_ticket(raw: string): string;
  export function encode_share_ticket(ticket_json: string): string;
  export function initSync(module: { module: BufferSource | WebAssembly.Module }): unknown;
  export default function init(): Promise<unknown>;
}
