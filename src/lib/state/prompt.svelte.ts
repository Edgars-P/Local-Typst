// tiny promise-based prompt / confirm dialogs
interface PromptReq {
	title: string;
	description?: string;
	value?: string;
	confirm?: boolean;
	okLabel?: string;
	destructive?: boolean;
	resolve: (v: string | null) => void;
}

class PromptState {
	req = $state<PromptReq | null>(null);

	ask(title: string, value = '', description?: string): Promise<string | null> {
		return new Promise((resolve) => (this.req = { title, value, description, resolve }));
	}

	confirm(title: string, description?: string, okLabel = 'OK', destructive = false): Promise<boolean> {
		return new Promise((resolve) => (this.req = { title, description, confirm: true, okLabel, destructive, resolve: (v) => resolve(v !== null) }));
	}

	close(v: string | null) {
		this.req?.resolve(v);
		this.req = null;
	}
}

export const prompt = new PromptState();
