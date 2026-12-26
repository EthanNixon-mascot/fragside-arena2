import type { GameMode } from '../core/Settings';

export type RoundPhase = 'freeze' | 'live' | 'round_end' | 'match_end';

export interface KillFeedItem {
  id: number;
  killer: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  killerSide: 'SEAL' | 'OPFOR';
  timestamp: number;
}

export interface MatchStats {
  playerScore: number;
  botScore: number;
  roundNumber: number;
  kills: number;
  deaths: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  roundDamageGiven: number;
  roundHitsGiven: number;
  roundDamageTaken: number;
  roundHitsTaken: number;
}

export class MatchManager {
  readonly roundsToWin = 9;
  mode: GameMode = 'duel_1v1';
  phase: RoundPhase = 'freeze';
  phaseTimer = 2.0;
  roundTimer = 75.0;
  lastWinner: 'player' | 'bot' | 'draw' | null = null;
  lastBannerTitle = '';
  lastBannerSubtitle = '';

  readonly stats: MatchStats = {
    playerScore: 0,
    botScore: 0,
    roundNumber: 1,
    kills: 0,
    deaths: 0,
    headshots: 0,
    shotsFired: 0,
    shotsHit: 0,
    roundDamageGiven: 0,
    roundHitsGiven: 0,
    roundDamageTaken: 0,
    roundHitsTaken: 0,
  };

  readonly killFeed: KillFeedItem[] = [];
  private killFeedSeq = 1;

  resetMatch(mode: GameMode): void {
    this.mode = mode;
    this.stats.playerScore = 0;
    this.stats.botScore = 0;
    this.stats.roundNumber = 1;
    this.stats.kills = 0;
    this.stats.deaths = 0;
    this.stats.headshots = 0;
    this.stats.shotsFired = 0;
    this.stats.shotsHit = 0;
    this.killFeed.length = 0;
    this.startRound();
  }

  startRound(): void {
    this.stats.roundDamageGiven = 0;
    this.stats.roundHitsGiven = 0;
    this.stats.roundDamageTaken = 0;
    this.stats.roundHitsTaken = 0;
    this.lastWinner = null;

    if (this.mode === 'aim_practice') {
      this.phase = 'live';
      this.phaseTimer = 0;
      this.roundTimer = 999;
      this.lastBannerTitle = 'AIM & RECOIL PRACTICE';
      this.lastBannerSubtitle = 'STRAFING TARGET BOT + EAST SPRAY WALL';
    } else {
      this.phase = 'freeze';
      this.phaseTimer = 2.2;
      this.roundTimer = 75.0;
      this.lastBannerTitle = `ROUND ${this.stats.roundNumber}`;
      this.lastBannerSubtitle = 'SELECT WEAPON [1-4] · HOLD ANGLES';
    }
  }

  recordPlayerShot(): void {
    this.stats.shotsFired++;
  }

  recordPlayerHit(damage: number): void {
    this.stats.shotsHit++;
    this.stats.roundDamageGiven += Math.round(damage);
    this.stats.roundHitsGiven++;
  }

  recordPlayerDamaged(damage: number): void {
    this.stats.roundDamageTaken += Math.round(damage);
    this.stats.roundHitsTaken++;
  }

  pushKillFeed(killer: string, victim: string, weapon: string, headshot: boolean, killerSide: 'SEAL' | 'OPFOR'): void {
    this.killFeed.unshift({
      id: this.killFeedSeq++,
      killer,
      victim,
      weapon,
      headshot,
      killerSide,
      timestamp: performance.now(),
    });
    if (this.killFeed.length > 5) {
      this.killFeed.pop();
    }
  }

  endRound(winner: 'player' | 'bot', weaponName: string, headshot: boolean, playerName: string, botName: string): void {
    if (this.mode === 'aim_practice') {
      this.stats.kills++;
      if (headshot) this.stats.headshots++;
      this.pushKillFeed(playerName, botName, weaponName, headshot, 'SEAL');
      return;
    }

    if (this.phase !== 'live') return;
    this.lastWinner = winner;

    if (winner === 'player') {
      this.stats.playerScore++;
      this.stats.kills++;
      if (headshot) this.stats.headshots++;
      this.pushKillFeed(playerName, botName, weaponName, headshot, 'SEAL');
      this.lastBannerTitle = headshot ? 'ROUND WON — HEADSHOT' : 'ROUND WON';
      this.lastBannerSubtitle = `Eliminated ${botName} (${this.stats.roundDamageGiven} dmg in ${this.stats.roundHitsGiven} hit${this.stats.roundHitsGiven === 1 ? '' : 's'})`;
    } else {
      this.stats.botScore++;
      this.stats.deaths++;
      this.pushKillFeed(botName, playerName, weaponName, headshot, 'OPFOR');
      this.lastBannerTitle = 'ELIMINATED';
      this.lastBannerSubtitle = `Damage Given: ${this.stats.roundDamageGiven} in ${this.stats.roundHitsGiven} · Taken: ${this.stats.roundDamageTaken} in ${this.stats.roundHitsTaken}`;
    }

    if (this.stats.playerScore >= this.roundsToWin || this.stats.botScore >= this.roundsToWin) {
      this.phase = 'match_end';
      this.phaseTimer = 5.0;
      this.lastBannerTitle =
        this.stats.playerScore >= this.roundsToWin ? 'MATCH VICTORY' : 'MATCH DEFEAT';
      this.lastBannerSubtitle = `FINAL SCORE ${this.stats.playerScore} – ${this.stats.botScore} · HS ${this.getHeadshotPercent()}%`;
    } else {
      this.phase = 'round_end';
      this.phaseTimer = 3.0;
    }
  }

  /**
   * Advances round timers. Returns lifecycle event when a phase changes.
   */
  update(dt: number): 'go_live' | 'next_round' | 'restart_match' | null {
    // Prune killfeed older than 6s
    const now = performance.now();
    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      if (now - this.killFeed[i].timestamp > 6000) {
        this.killFeed.splice(i, 1);
      }
    }

    if (this.mode === 'aim_practice') return null;

    if (this.phase === 'freeze') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = 'live';
        this.phaseTimer = 0;
        return 'go_live';
      }
    } else if (this.phase === 'live') {
      this.roundTimer -= dt;
      if (this.roundTimer <= 0) {
        this.phase = 'round_end';
        this.phaseTimer = 2.6;
        this.lastWinner = 'draw';
        this.lastBannerTitle = 'TIME EXPIRED';
        this.lastBannerSubtitle = 'ROUND DRAW — RESETTING SPAWNS';
      }
    } else if (this.phase === 'round_end') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.stats.roundNumber++;
        this.startRound();
        return 'next_round';
      }
    } else if (this.phase === 'match_end') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.resetMatch(this.mode);
        return 'restart_match';
      }
    }
    return null;
  }

  getAccuracyPercent(): number {
    if (this.stats.shotsFired === 0) return 0;
    return Math.round((this.stats.shotsHit / this.stats.shotsFired) * 100);
  }

  getHeadshotPercent(): number {
    if (this.stats.kills === 0) return 0;
    return Math.round((this.stats.headshots / this.stats.kills) * 100);
  }
}
