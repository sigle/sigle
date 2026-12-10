const QUESTIONS = [
  {
    question: "What happens to my posts if Sigle shuts down?",
    answer:
      "They stay online. The full Markdown text and metadata of every published post live on Arweave, signed by your wallet and timestamped on Bitcoin. Anyone can read it from an Arweave gateway and verify your signature and .ots proof without Sigle.",
  },
  {
    question: "Do I need crypto or a .btc name?",
    answer:
      "You need a Stacks wallet like Leather or Xverse, but no tokens and no fees. Signing in and publishing only sign an off-chain message. A .btc name is optional, and you can also publish under your wallet address.",
  },
  {
    question: "Can I edit or delete a post after publishing?",
    answer:
      "You can edit a post (which archives a new revision) or hide it from your Sigle blog and RSS feed anytime. Because Arweave is permanent, previously published versions remain on the network, so only publish when you're ready for a post to be public.",
  },
  {
    question: "What happened to my old Sigle posts on Gaia?",
    answer:
      "When Stacks retired Gaia storage, we archived existing public blogs so writers wouldn't lose their work. Connect your original wallet to download a .zip backup or import your old posts into the new Sigle as drafts.",
  },
];

export const HomeFaq = () => (
  <section className="mx-auto mt-24 max-w-5xl px-4 md:mt-32">
    <h2 className="mb-6 headline text-3xl">Questions</h2>

    <dl className="border-t border-border">
      {QUESTIONS.map((item) => (
        <div
          key={item.question}
          className="grid gap-3 border-b border-border py-6 md:grid-cols-[2fr_3fr] md:gap-12"
        >
          <dt className="text-base font-medium text-pretty">{item.question}</dt>
          <dd className="text-sm text-pretty text-muted-foreground">
            {item.answer}
          </dd>
        </div>
      ))}
    </dl>
  </section>
);
