import type { DisasterSeverity, PriorityAssessment, PriorityBreakdown } from '../../src/types/resqmind.ts';

export interface PriorityWeights {
  damageSeverity: number; // default 0.35
  affectedPeople: number; // default 0.30
  accessibilityRisk: number; // default 0.20
  criticalInfrastructure: number; // default 0.15
}

export const DEFAULT_PRIORITY_WEIGHTS: PriorityWeights = {
  damageSeverity: 0.35,
  affectedPeople: 0.30,
  accessibilityRisk: 0.20,
  criticalInfrastructure: 0.15,
};

export interface ZonePriorityInput {
  zoneName: string;
  lat: number | null;
  lng: number | null;
  severity: DisasterSeverity;
  detectedPeopleCount: number;
  sosCount: number;
  sosPeopleReported: number | null;
  roadStatus: 'accessible' | 'partial_detour' | 'blocked_isolated' | 'unknown';
  affectedInfrastructure: string[];
  supportingEvidence: string;
}

function severityToScore(severity: DisasterSeverity): number {
  switch (severity) {
    case 'Critical':
      return 95;
    case 'High':
      return 78;
    case 'Moderate':
      return 52;
    case 'Low':
      return 25;
    case 'Insufficient evidence':
    default:
      return 15;
  }
}

function roadStatusToRiskScore(status: ZonePriorityInput['roadStatus']): number {
  switch (status) {
    case 'blocked_isolated':
      return 95;
    case 'partial_detour':
      return 62;
    case 'unknown':
      return 50;
    case 'accessible':
    default:
      return 15;
  }
}

export function computeDeterministicPriority(
  missionId: string,
  input: ZonePriorityInput,
  weights: PriorityWeights = DEFAULT_PRIORITY_WEIGHTS,
  aiRationale?: string,
): Omit<PriorityAssessment, 'id' | 'createdAt'> {
  const missingDataNotes: string[] = [];

  const damageScore = severityToScore(input.severity);
  if (input.severity === 'Insufficient evidence') {
    missingDataNotes.push('Insufficient visual damage evidence; score relies on conservative baseline.');
  }

  // Never invent missing population figures: only count observed detections + citizen-reported SOS headcounts
  const hasPeopleObservation =
    input.detectedPeopleCount > 0 || (input.sosPeopleReported !== null && input.sosPeopleReported > 0);
  const totalObservedPeople = input.detectedPeopleCount + (input.sosPeopleReported ?? 0);

  let peopleScore: number;
  if (!hasPeopleObservation && input.sosCount === 0) {
    peopleScore = 20;
    missingDataNotes.push('No verified population or casualty count observed in detections or SOS reports.');
  } else {
    // Deterministic saturating scale: 1 person -> 35, 10 -> 65, 30+ -> 90-100, plus active SOS weight
    peopleScore = Math.min(100, Math.round(25 + totalObservedPeople * 2.2 + input.sosCount * 12));
  }

  const accessibilityScore = roadStatusToRiskScore(input.roadStatus);
  if (input.roadStatus === 'unknown') {
    missingDataNotes.push('Road accessibility status is unknown and requires ground verification.');
  }

  const infraCount = input.affectedInfrastructure.length;
  const hasCriticalKeyword = input.affectedInfrastructure.some((item) =>
    /bridge|hospital|power|substation|railway|arterial|water/i.test(item),
  );
  const infrastructureScore =
    infraCount === 0
      ? 15
      : Math.min(100, 35 + infraCount * 15 + (hasCriticalKeyword ? 20 : 0));

  const contributingFactors: PriorityBreakdown = {
    damageSeverityComponent: Number((damageScore * weights.damageSeverity).toFixed(2)),
    affectedPeopleComponent: Number((peopleScore * weights.affectedPeople).toFixed(2)),
    accessibilityRiskComponent: Number((accessibilityScore * weights.accessibilityRisk).toFixed(2)),
    infrastructureImpactComponent: Number((infrastructureScore * weights.criticalInfrastructure).toFixed(2)),
  };

  const totalScore = Number(
    (
      contributingFactors.damageSeverityComponent +
      contributingFactors.affectedPeopleComponent +
      contributingFactors.accessibilityRiskComponent +
      contributingFactors.infrastructureImpactComponent
    ).toFixed(1),
  );

  let priorityCategory: PriorityAssessment['priorityCategory'] = 'Low';
  if (totalScore >= 75) priorityCategory = 'Critical';
  else if (totalScore >= 55) priorityCategory = 'High';
  else if (totalScore >= 35) priorityCategory = 'Moderate';

  const confidenceLevel: PriorityAssessment['confidenceLevel'] =
    missingDataNotes.length === 0 ? 'High' : missingDataNotes.length === 1 ? 'Medium' : 'Low';

  const defaultRationale = `${input.zoneName} scored ${totalScore}/100 (${priorityCategory}): damage severity is ${input.severity} (${damageScore}), observed people/SOS impact is ${peopleScore} (${totalObservedPeople} observed/reported across ${input.sosCount} SOS alerts), accessibility risk is ${accessibilityScore} (${input.roadStatus}), and critical infrastructure impact is ${infrastructureScore}.`;

  return {
    missionId,
    zoneName: input.zoneName,
    lat: input.lat,
    lng: input.lng,
    damageScore,
    peopleScore,
    accessibilityScore,
    infrastructureScore,
    totalScore,
    priorityCategory,
    contributingFactors,
    supportingEvidence: input.supportingEvidence,
    confidenceLevel,
    missingDataNotes,
    rationale: aiRationale || defaultRationale,
    manualOverrideScore: null,
    overrideReason: null,
    overriddenBy: null,
  };
}
