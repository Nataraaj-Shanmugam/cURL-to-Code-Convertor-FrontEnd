import { Code2, ArrowRight, BookOpen } from "lucide-react";
import { lazy, Suspense } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { FadeInSection } from "@/components/ui/fade-in-section";

// The hero picture is decorative and the five code snippets in it are text-heavy, so it loads just after the
// first paint (into a box of its final size, so nothing shifts) and stays out of the initial chunk.
const HeroStack3D = lazy(() => import("@/components/features/home/HeroStack3D"));
// Below the fold, so it loads after the first paint and stays out of the initial chunk.
const Showcase3D = lazy(() => import("@/components/features/home/Showcase3D"));
// Below the fold too: the ring and its four step pictures load after the first paint, into a box of their height.
// SAMPLES ONLY: ?suites=a|b|now picks the Built for whole API suites design.
const SuitesTiles = lazy(() => import("@/components/features/home/SuitesTiles"));
const SuitesStage = lazy(() => import("@/components/features/home/SuitesStage"));
const HowItWorksRing = lazy(() => import("@/components/features/home/HowItWorksRing"));
// Below the fold too: the features window and its seven scenes load after the first paint.
const FeaturesSpotlight = lazy(() => import("@/components/features/home/FeaturesSpotlight"));

export default function Home() {
  const [params] = useSearchParams();
  const suites = params.get("suites") ?? "a";
  const navigate = useNavigate();

  const handleGetStarted = () => navigate("/playground");

  return (
    <div className="min-h-screen">
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-noise">
        <div className="absolute inset-0 bg-grid opacity-50 dark:opacity-30"></div>
        {/* Gradient mesh blob */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[400px] bg-primary/10 rounded-full blur-[120px] pointer-events-none" />
        <div className="relative container mx-auto px-4 py-20 md:py-28">
          <div className="grid md:grid-cols-2 gap-12 items-center max-w-6xl mx-auto">
            {/* Left: Text */}
            <div className="space-y-6 animate-hero-left">
              <div className="w-14 h-14 bg-primary rounded-2xl flex items-center justify-center shadow-lg shadow-primary/25">
                <Code2 className="w-7 h-7 text-primary-foreground" strokeWidth={2.5} />
              </div>

              <div className="space-y-4">
                <h1 className="text-4xl md:text-5xl lg:text-6xl font-extrabold tracking-tight font-mono">
                  <span className="text-foreground">Curl Craft</span>{" "}
                  <span className="text-primary">Assured</span>
                </h1>

                <p className="text-lg md:text-xl text-muted-foreground max-w-lg font-sans">
                  Turn cURL commands into ready-to-run API tests for REST Assured, Java HttpClient,
                  Playwright and pytest, with a visual editor in between
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <Button onClick={handleGetStarted} size="lg" className="gap-2 text-base group">
                  Get Started
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </Button>
                <Button asChild variant="outline" size="lg" className="gap-2 text-base">
                  <Link to="/docs">
                    <BookOpen className="w-4 h-4" aria-hidden="true" />
                    Documentation
                  </Link>
                </Button>
              </div>
            </div>

            {/* Right: the request moving from cURL to editor to test, in 3D; it stands in for a screenshot */}
            <div className="mx-auto w-full max-w-md md:max-w-none animate-hero-right">
              <Suspense fallback={<div className="h-[384px] sm:h-[464px]" aria-hidden="true" />}>
                <HeroStack3D />
              </Suspense>
            </div>
          </div>
        </div>
      </section>

      {/* Highlights in 3D */}
      <FadeInSection>
        <section className="container mx-auto px-4 py-16" aria-labelledby="highlights-heading">
          <div className="text-center mb-12">
            <h2 id="highlights-heading" className="text-3xl md:text-4xl font-bold mb-3">
              Built for whole API suites
            </h2>
            <p className="text-muted-foreground text-lg font-sans">
              From one request to a collection, in the language your team tests in
            </p>
          </div>
          <Suspense fallback={<div className="min-h-[22rem]" aria-hidden="true" />}>
            {suites === "now" ? <Showcase3D /> : suites === "b" ? <SuitesStage /> : <SuitesTiles />}
          </Suspense>
        </section>
      </FadeInSection>

      {/* Powerful Features: one window that shows each feature at work */}
      <FadeInSection>
        <section className="container mx-auto px-4 py-16" aria-labelledby="powerful-features">
          <div className="text-center mb-10">
            <h2 id="powerful-features" className="text-3xl md:text-4xl font-bold mb-3">
              Powerful Features
            </h2>
            <p className="text-muted-foreground text-lg font-sans">
              Everything you need to turn cURL into API tests
            </p>
          </div>
          <Suspense
            fallback={<div className="h-[38rem] sm:h-[36rem] lg:h-[23rem]" aria-hidden="true" />}
          >
            <FeaturesSpotlight labelledBy="powerful-features" />
          </Suspense>
        </section>
      </FadeInSection>

      {/* How It Works */}
      <FadeInSection>
        {/* No side padding of its own below 640px: the page already has a 16px gutter, and the ring needs the room.
            max-sm: because .container sets its own padding after plain px-* utilities. */}
        <section className="container mx-auto py-16 max-sm:px-0">
          <div
            data-testid="how-it-works-panel"
            className="bg-muted/40 rounded-2xl px-4 py-8 sm:p-8 md:p-12"
          >
            <div className="text-center mb-12">
              <h2 id="how-it-works" className="text-3xl md:text-4xl font-bold mb-3">
                How It Works
              </h2>
              <p className="text-muted-foreground text-lg font-sans">
                Four simple steps to generate your test code
              </p>
            </div>

            <Suspense fallback={<div className="h-[31rem] md:h-[33rem]" />}>
              <HowItWorksRing labelledBy="how-it-works" />
            </Suspense>
          </div>
        </section>
      </FadeInSection>

      {/* CTA Section */}
      <FadeInSection>
        <section className="container mx-auto px-4 py-16 pb-24">
          <div className="max-w-3xl mx-auto">
            <div className="rounded-xl border-2 border-primary/20 bg-accent/30 text-card-foreground">
              <div className="p-10 text-center">
                <h2 className="text-3xl md:text-4xl font-bold mb-3">
                  Ready to Transform Your Testing Workflow?
                </h2>
                <p className="text-lg text-muted-foreground mb-8 font-sans">
                  Start turning your cURL commands into API tests in seconds
                </p>
                <Button onClick={handleGetStarted} size="lg" className="gap-2 text-base group">
                  Open Playground
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </Button>
              </div>
            </div>
          </div>
        </section>
      </FadeInSection>
    </div>
  );
}
