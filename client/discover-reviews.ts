import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";

import { discoverReviewsRpc } from "../shared/contracts";
import type { DiscoverReview, SearchResult } from "../shared/contracts";

export function useDiscoverReviews(result: SearchResult | undefined, reviewer: string | null) {
  const read = useRpc(discoverReviewsRpc);
  const [loaded, setLoaded] = useState<{ result: SearchResult; reviewer: string; reviews: Map<string, DiscoverReview> }>();

  useEffect(() => {
    if (!result?.pulls.length || !reviewer) return;
    let active = true;
    async function load(page: SearchResult, login: string) {
      const reviews = new Map<string, DiscoverReview>();
      for (let index = 0; active && index < page.pulls.length; index += 3) {
        const pulls = page.pulls.slice(index, index + 3);
        const batch = await read({ pulls, reviewer: login }).catch((error: unknown) => pulls.map(({ id }) => ({
          id, review: null, error: error instanceof Error ? error.message : "Could not load GitHub reviews.",
        })));
        if (!active) return;
        for (const item of batch) reviews.set(item.id, item);
        setLoaded({ result: page, reviewer: login, reviews: new Map(reviews) });
      }
    }
    void load(result, reviewer);
    return () => { active = false; };
  }, [read, result, reviewer]);

  return loaded?.result === result && loaded?.reviewer === reviewer ? loaded.reviews : undefined;
}
