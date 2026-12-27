export interface IDapMessage {
    seq: number;
    type: 'request' | 'response' | 'event';
}

export interface IDapRequest extends IDapMessage {
    type: 'request';
    command: string;
    arguments?: Record<string, unknown>;
}

export interface IDapResponse extends IDapMessage {
    type: 'response';
    request_seq: number;
    success: boolean;
    command: string;
    message?: string;
    body?: Record<string, unknown>;
}

export interface IDapEvent extends IDapMessage {
    type: 'event';
    event: string;
    body?: Record<string, unknown>;
}

export function makeDapResponse(
    seq: number,
    request: IDapRequest,
    body?: Record<string, unknown>
): IDapResponse {
    return {
        seq,
        type: 'response',
        request_seq: request.seq,
        success: true,
        command: request.command,
        body
    };
}

export function makeDapErrorResponse(
    seq: number,
    request: IDapRequest,
    message: string
): IDapResponse {
    return {
        seq,
        type: 'response',
        request_seq: request.seq,
        success: false,
        command: request.command,
        message
    };
}

export function makeDapEvent(
    seq: number,
    event: string,
    body?: Record<string, unknown>
): IDapEvent {
    return {
        seq,
        type: 'event',
        event,
        body
    };
}
