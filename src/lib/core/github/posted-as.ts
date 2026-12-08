/**
 * The kinds of review GitHub takes, and what a posted review was there,
 * apart from `github-review.ts` so a finished review's record
 * (`review/review-export.ts`) names them without importing the posting
 * rules, which import it.
 */

/** What a review posted to GitHub says of the pull request, the reviewer's choice. */
export type GitHubReviewKind = 'comment' | 'approve' | 'request-changes';

/** What a posted review was on GitHub: published as one of the kinds, or a draft. */
export type PostedAs = GitHubReviewKind | 'draft';
