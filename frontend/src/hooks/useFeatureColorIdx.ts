import { useFeatures } from '@/hooks/useFeatures'
import { getFeatureColorIdx, lineageRootId } from '@/utils/featureColors'

/**
 * The colour index of a feature's stories: its lineage root's, so a continuation
 * in a later PI keeps the colour of the feature it continues.
 */
export function useFeatureColorIdx(projectId: string, featureId: string): number {
  const { data: allFeatures = [] } = useFeatures(projectId)
  const featureById = new Map(allFeatures.map((f) => [f.system_id, f]))
  return getFeatureColorIdx(lineageRootId(featureId, featureById))
}
