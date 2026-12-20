import {
  Code2,
  Edit3,
  FileJson,
  Zap,
  CheckCircle2,
  ArrowRight,
  Sparkles,
  Download,
  Eye,
  Settings,
  Copy,
  BookOpen,
  Package,
  ShieldCheck,
} from "lucide-react";
import { lazy, Suspense, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { FadeInSection } from "@/components/ui/fade-in-section";

// The hero picture is decorative and the five code snippets in it are text-heavy, so it loads just after the
// first paint (into a box of its final size, so nothing shifts) and stays out of the initial chunk.
const HeroStack3D = lazy(() => import("@/components/features/home/HeroStack3D"));
// Below the fold, so it loads after the first paint and stays out of the initial chunk.
const Showcase3D = lazy(() => import("@/components/features/home/Showcase3D"));

export default function Home() {
  const navigate = useNavigate();

  // Short on purpose: one line each, the detail is in the docs.
  const features = [
    { icon: Code2, title: "Smart parsing", description: "Any cURL, from a terminal or DevTools" },
    {
      icon: Edit3,
      title: "Visual editor",
      description: "Headers, params and body, edited in place",
    },
    { icon: Zap, title: "Ready-to-run tests", description: "Assertions and logging built in" },
    { icon: FileJson, title: "JSON body editor", description: "Browse and edit nested JSON" },
    {
      icon: ShieldCheck,
      title: "Secrets kept out",
      description: "Tokens read from environment variables",
    },
    {
      icon: Package,
      title: "Build files included",
      description: "pom.xml, package.json or requirements.txt",
    },
  ];
  const steps = [
    {
      icon: Copy,
      text: "Paste your cURL command",
      detail: "From Postman, Chrome DevTools, or any source",
    },
    { icon: Eye, text: "Review & Edit", detail: "Modify any part of the request visually" },
    {
      icon: Settings,
      text: "Configure Generation",
      detail: "Set class names, assertions, and options",
    },
    {
      icon: Download,
      text: "Export Code",
      detail: "Copy or download the tests, POJOs and build files",
    },
  ];

  const capabilities = [
    "All HTTP methods (GET, POST, PUT, PATCH, DELETE)",
    "Headers, cookies, and authentication",
    "Query parameters and path variables",
    "JSON, form-data, and raw body types",
    "SSL/TLS and network configurations",
    "Full test class or method-only generation",
    "Automatic POJO creation with Lombok",
    "Complete Maven dependencies (pom.xml)",
    "Five targets: REST Assured, Java HttpClient, Playwright TS, Playwright Java, pytest",
    "Live code beside the editor as you type",
    "Light & dark theme support",
    "Export to JSON for backup",
  ];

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
            <Showcase3D />
          </Suspense>
        </section>
      </FadeInSection>

      {/* Features Grid */}
      <FadeInSection>
        <section className="container mx-auto px-4 py-16">
          <div className="text-center mb-12">
            <h2 className="text-3xl md:text-4xl font-bold mb-3">Powerful Features</h2>
            <p className="text-muted-foreground text-lg font-sans">
              Everything you need to turn cURL into API tests
            </p>
          </div>

          <ul className="reveal-stagger grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 max-w-4xl mx-auto">
            {features.map((feature, index) => {
              const Icon = feature.icon;
              return (
                <li
                  key={feature.title}
                  className="group flex flex-col items-start gap-3 rounded-xl border bg-card p-4 sm:p-5 transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg"
                  style={{ "--i": index } as CSSProperties}
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 transition-all duration-300 group-hover:scale-110 group-hover:-rotate-6 group-hover:bg-primary group-hover:text-primary-foreground">
                    <Icon className="h-5 w-5 text-primary transition-colors group-hover:text-primary-foreground" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold font-mono text-foreground">
                      {feature.title}
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground font-sans">
                      {feature.description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </FadeInSection>

      {/* How It Works */}
      <FadeInSection>
        <section className="container mx-auto px-4 py-16">
          <div className="bg-muted/40 rounded-2xl p-8 md:p-12">
            <div className="text-center mb-12">
              <h2 className="text-3xl md:text-4xl font-bold mb-3">How It Works</h2>
              <p className="text-muted-foreground text-lg font-sans">
                Four simple steps to generate your test code
              </p>
            </div>

            <div className="grid md:grid-cols-4 gap-0 max-w-6xl mx-auto">
              {steps.map((step, index) => {
                const Icon = step.icon;
                return (
                  <div key={index} className="relative flex flex-col items-center px-4">
                    {/* Step number + icon circle */}
                    <div className="relative z-10 w-14 h-14 rounded-full bg-primary/10 border-2 border-primary/30 flex items-center justify-center mb-4">
                      <Icon className="w-6 h-6 text-primary" />
                      <span className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-[10px] font-mono shadow-sm">
                        {index + 1}
                      </span>
                    </div>
                    {/* Connecting line */}
                    {index < steps.length - 1 && (
                      <div className="hidden md:block absolute top-7 left-[calc(50%+28px)] w-[calc(100%-56px)] right-0">
                        <div className="h-px bg-border w-full" />
                        <ArrowRight className="absolute -right-2 -top-1.5 w-3 h-3 text-muted-foreground" />
                      </div>
                    )}
                    {/* Text */}
                    <h3 className="font-semibold mb-1 text-sm font-mono text-center">
                      {step.text}
                    </h3>
                    <p className="text-xs text-muted-foreground font-sans text-center">
                      {step.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </FadeInSection>

      {/* Capabilities */}
      <FadeInSection>
        <section className="container mx-auto px-4 py-16">
          <div className="max-w-4xl mx-auto">
            <div className="rounded-xl border bg-card text-card-foreground shadow-sm">
              <div className="p-8">
                <div className="flex items-center gap-3 mb-6">
                  <Sparkles className="w-6 h-6 text-primary" />
                  <h2 className="text-2xl md:text-3xl font-bold">What You Can Do</h2>
                </div>
                <div className="grid md:grid-cols-2 gap-3">
                  {capabilities.map((capability, index) => (
                    <div key={index} className="flex items-start gap-3">
                      <CheckCircle2 className="w-4 h-4 text-primary flex-shrink-0 mt-1" />
                      <span className="text-sm text-muted-foreground font-sans">{capability}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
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
