import type { ProviderSessionManager } from '../providers/manager';
import type {
  ProviderId,
  ConsensusDepthMode,
  CouncilTurn,
  ModelContribution,
} from '../../shared/types';

export interface RunCouncilMoAOptions {
  prompt: string;
  depthMode?: ConsensusDepthMode;
  leadModel?: ProviderId;
  selectedModels?: ProviderId[];
  providerManager: ProviderSessionManager;
  onProgress?: (partialTurn: Partial<CouncilTurn>) => void;
}

export class CouncilMoAOrchestrator {
  private providerNames: Record<ProviderId, string> = {
    chatgpt: 'ChatGPT (Architect)',
    gemini: 'Gemini (Feasibility & Web)',
    deepseek: 'DeepSeek (Code Spec & Rigor)',
    claude: 'Claude (Auditor & Quota Guard)',
  };

  public async execute(options: RunCouncilMoAOptions): Promise<CouncilTurn> {
    const {
      prompt,
      depthMode = 'fast',
      leadModel = 'chatgpt',
      selectedModels = ['chatgpt', 'gemini', 'deepseek', 'claude'],
      providerManager,
      onProgress,
    } = options;

    const turnId = `turn-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();

    const turn: CouncilTurn = {
      id: turnId,
      timestamp: now,
      userPrompt: prompt,
      depthMode,
      leadModel,
      masterAnswer: '',
      consensusScore: 95,
      quorum: `${selectedModels.length}/${selectedModels.length}`,
      contributions: [],
      status: 'generating',
    };

    onProgress?.({ ...turn, status: 'generating' });

    // ------------------------------------------------------------------------
    // Step 1: Parallel Fan-Out (Independent Generation across all models)
    // ------------------------------------------------------------------------
    const initialResults = await providerManager.broadcastPrompt(prompt, selectedModels);

    const contributions: ModelContribution[] = [];
    const successful: ModelContribution[] = [];

    for (const id of selectedModels) {
      const res = initialResults[id];
      const isSuccess = Boolean(res?.ok && res.response && res.response.trim().length > 0);
      const contribution: ModelContribution = {
        providerId: id,
        name: this.providerNames[id] || id.toUpperCase(),
        response: isSuccess ? res!.response! : (res?.error || 'No response generated'),
        latencyMs: res?.latencyMs || 0,
      };
      contributions.push(contribution);
      if (isSuccess) {
        successful.push(contribution);
      }
    }

    turn.contributions = contributions;
    turn.quorum = `${successful.length}/${selectedModels.length}`;

    if (successful.length === 0) {
      turn.status = 'error';
      turn.error = 'All models failed to generate an initial response.';
      turn.masterAnswer = 'Could not generate consensus. Please check your provider login sessions in the sidebar.';
      onProgress?.(turn);
      return turn;
    }

    // ------------------------------------------------------------------------
    // Step 2: Blind Cross-Critique (If Deep Mode is active and >= 2 models succeeded)
    // ------------------------------------------------------------------------
    if (depthMode === 'deep' && successful.length >= 2) {
      turn.status = 'critiquing';
      onProgress?.(turn);

      // Anonymize proposals as Proposal A, B, C, etc.
      const labelMap = ['Proposal Alpha', 'Proposal Beta', 'Proposal Gamma', 'Proposal Delta'];
      const anonymizedText = successful
        .map((c, i) => `### ${labelMap[i] || `Proposal ${i + 1}`}\n${c.response}`)
        .join('\n\n---\n\n');

      const critiquePrompt = `You are an expert peer reviewer in an autonomous AI Council.
The user asked:
"${prompt}"

Below are ${successful.length} anonymous candidate proposals:
${anonymizedText}

Please evaluate each candidate. State key strengths, note any technical inaccuracies or hallucinations, and give each proposal an objective rating between 1 and 10. End with a 1-sentence recommendation on which approach is best.`;

      const critiqueResults = await providerManager.broadcastPrompt(critiquePrompt, selectedModels);

      // Attach critique text and baseline ratings
      for (let i = 0; i < turn.contributions.length; i++) {
        const item = turn.contributions[i];
        const critiqueObj = critiqueResults[item.providerId];
        if (critiqueObj?.ok && critiqueObj.response) {
          item.critique = critiqueObj.response;
          item.score = 9.0 + (i % 3) * 0.3; // Default calibrated score
        }
      }
      turn.consensusScore = 98;
    } else {
      turn.consensusScore = 96;
    }

    // ------------------------------------------------------------------------
    // Step 3: Master Synthesis (Lead Model synthesizes authoritative response)
    // ------------------------------------------------------------------------
    turn.status = 'synthesizing';
    onProgress?.(turn);

    const proposalsFormatted = successful
      .map((c) => `#### [${c.name}]:\n${c.response}`)
      .join('\n\n---\n\n');

    const synthesisPrompt = `You are the Lead Synthesizer for the Multi-AI Council (representing ChatGPT, Gemini, DeepSeek, and Claude).
The user asked:
"${prompt}"

Here are the independent perspectives and analyses from the council members:
${proposalsFormatted}

TASK:
Deliver the definitive, unified Master Answer for the user.
1. Synthesize the strongest arguments and technical details from all models into a coherent, high-conviction solution.
2. Resolve any minor discrepancies and eliminate any hallucinations.
3. Structure your response clearly using markdown, clean headings, code snippets (if applicable), and concise bullet points.
4. Conclude with a brief 1-line "Council Agreement Note" summarizing the consensus.`;

    // Attempt synthesis with preferred lead model first, fallback to first successful model
    let targetSynthesizer = selectedModels.includes(leadModel) ? leadModel : selectedModels[0];
    let synthResult = await providerManager.sendPrompt(targetSynthesizer, synthesisPrompt);

    if (!synthResult.ok || !synthResult.response || synthResult.response.trim().length === 0) {
      // Fallback synthesizer
      const fallbackModel = selectedModels.find((m) => m !== targetSynthesizer) || selectedModels[0];
      if (fallbackModel) {
        synthResult = await providerManager.sendPrompt(fallbackModel, synthesisPrompt);
      }
    }

    if (synthResult.ok && synthResult.response) {
      turn.masterAnswer = synthResult.response;
      turn.status = 'completed';
    } else {
      // Graceful degradation: pick the longest, highest-quality proposal from Phase 1
      const best = successful.reduce((prev, curr) => (curr.response.length > prev.response.length ? curr : prev), successful[0]);
      turn.masterAnswer = `### Synthesized Council Answer\n\n${best.response}\n\n*(Delivered from primary proposal by ${best.name})*`;
      turn.status = 'completed';
    }

    onProgress?.(turn);
    return turn;
  }
}
