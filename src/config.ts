// Prices, plan features and limits in one place. Prices are in US cents.
// Change a number here and the pricing page, the wizard and Stripe Checkout
// all pick it up.

export type PlanId = 'starter' | 'pro' | 'signature';

export interface Plan {
  id: PlanId;
  name: string;
  /** Charged every year. */
  yearly: number;
  /** Charged once, on top of the first year (Signature's design review). */
  setup: number;
  tagline: string;
  features: string[];
  customDomain: boolean;
  /** "Made with Wallspace" link in the footer. */
  badge: boolean;
  /** Visitors can download the student's résumé PDF. */
  resumeDownload: boolean;
  maxProjects: number;
  /** AI redrafts allowed per paid year (the free preview gets LIMITS.freeDrafts). */
  draftsPerYear: number;
  /** A person on the Wallspace team refines the design by hand. */
  designReview: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    yearly: 4900,
    setup: 0,
    tagline: 'Your portfolio, live at your own Wallspace address',
    features: [
      'Your site, written and designed from your résumé and work',
      'A design made for you, tweak or redesign any time',
      'Contact form that emails you',
      'Up to 12 projects',
      'Edit any time, plus 6 AI redrafts a year',
    ],
    customDomain: false,
    badge: true,
    resumeDownload: false,
    maxProjects: 12,
    draftsPerYear: 6,
    designReview: false,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    yearly: 9900,
    setup: 0,
    tagline: 'Your own .com, ready for internship season',
    features: [
      'Everything in Starter',
      'Your own domain (yourname.com), first year included',
      'Résumé download button',
      'No Wallspace link in the footer',
      'Up to 40 projects, 12 AI redrafts a year',
    ],
    customDomain: true,
    badge: false,
    resumeDownload: true,
    maxProjects: 40,
    draftsPerYear: 12,
    designReview: false,
  },
  signature: {
    id: 'signature',
    name: 'Signature',
    yearly: 9900,
    setup: 15000,
    tagline: 'A designer hand-tunes your site',
    features: [
      'Everything in Pro',
      'A designer reviews your site and refines the layout, image choices and write-ups',
      'Delivered within 5 days',
    ],
    customDomain: true,
    badge: false,
    resumeDownload: true,
    maxProjects: 40,
    draftsPerYear: 12,
    designReview: true,
  },
};

export const PLAN_ORDER: PlanId[] = ['starter', 'pro', 'signature'];

export const LIMITS = {
  /** AI drafts a site gets before paying. Each draft costs roughly a dollar in Claude usage. */
  freeDrafts: 2,
  /** Images per site. */
  maxImages: 80,
  /** Largest stored image file (the browser resizes before uploading). */
  maxImageBytes: 8 * 1024 * 1024,
  /** Largest résumé PDF. */
  maxResumeBytes: 12 * 1024 * 1024,
  /** Image widths the browser makes for each upload. */
  imageWidths: [480, 960, 1600, 2400] as const,
  /** Sign-in codes stay valid this long. */
  codeMinutes: 10,
  /** Wrong guesses allowed on one code. */
  codeAttempts: 5,
  /** Codes one email address can be sent in an hour (each new code allows `codeAttempts` more guesses). */
  codesPerEmailPerHour: 8,
  /** Codes one network address can ask for in an hour. Generous: a whole class may share one campus address. */
  codesPerIpPerHour: 200,
  /** School codes one inbox can be sent in an hour (it may not belong to the person asking). */
  schoolCodesPerInboxPerHour: 4,
  /** Comments one student can post in a day, and in their first day after confirming their school. */
  commentsPerDay: 40,
  commentsFirstDay: 10,
  /** Sessions last this long. */
  sessionDays: 30,
};

export const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

export const firstYearTotal = (plan: Plan) => plan.yearly + plan.setup;
