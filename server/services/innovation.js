/**
 * Innovation Analysis Service - Uses academic-paper argument_builder framework
 *
 * Refactored to use argument_builder_agent from academic-paper skill
 */

const path = require('path');
const { SkillOrchestrator, skillRegistry } = require('./skill-orchestrator');
const config = require('../config');
const pdfParser = require('./pdf-parser');
const logger = require('../utils/logger');

// Skill paths
const ACADEMIC_PAPER_SKILL = path.join(config.paths.skills, 'academic-research-skills-main', 'academic-paper');

/**
 * Analyze innovation points using argument_builder_agent
 */
async function analyzeInnovation(filePaths) {
  try {
    // Extract text from PDFs
    const allTexts = [];

    for (const filePath of filePaths) {
      try {
        const text = await pdfParser.extractText(filePath);
        allTexts.push(text);
      } catch (err) {
        logger.warn(`Failed to extract text from ${filePath}: ${err.message}`);
      }
    }

    if (allTexts.length === 0) {
      throw new Error('无法从上传的文件中提取文本');
    }

    const combinedText = allTexts.join('\n\n---\n\n');

    // Truncate if too long
    const maxChars = 50000;
    const truncatedText =
      combinedText.length > maxChars
        ? combinedText.slice(0, maxChars) + '\n\n[... 文本已截断 ...]'
        : combinedText;

    const userMessage = [
      `# 创新点分析请求`,
      ``,
      `请分析以下参考文献内容，找出可能的创新点：`,
      ``,
      `## 参考文献内容`,
      ``,
      truncatedText,
      ``,
      `## 分析要求`,
      ``,
      `请从以下维度进行分析：`,
      `1. 方法层面的创新点`,
      `2. 应用层面的创新点`,
      `3. 理论层面的创新点`,
      `4. 数据与实验层面的创新点`,
      ``,
      `对于每个创新点，请构建完整的 Claim-Evidence-Reasoning 论证链。`,
      `最后给出 3-5 个最具可行性的创新研究方向建议。`
    ].join('\n');

    // Use the orchestrator to run the argument_builder phase
    const orchestrator = new SkillOrchestrator();

    // For innovation analysis, we use a custom approach that runs argument_builder
    // since we don't need the full 12-agent pipeline

    // Get skill definition
    const skill = skillRegistry.getSkill(ACADEMIC_PAPER_SKILL);

    // Find the argument_builder_agent
    const argumentBuilderAgent = skill.agents.get('argument_builder_agent');
    if (!argumentBuilderAgent) {
      throw new Error('argument_builder_agent not found in academic-paper skill');
    }

    // Load and execute argument_builder agent directly
    const fs = require('fs');
    const AgentExecutor = require('./skill-orchestrator/AgentExecutor');
    const agentExecutor = new AgentExecutor();

    const agentPath = path.join(ACADEMIC_PAPER_SKILL, argumentBuilderAgent.definitionFile);

    // Load reference files for argument_builder
    const references = [];

    // Load structure_architect reference path for context (AgentExecutor reads file paths)
    const structArchPath = path.join(ACADEMIC_PAPER_SKILL, 'agents', 'structure_architect_agent.md');
    if (fs.existsSync(structArchPath)) {
      references.push(structArchPath);
    }

    const result = await agentExecutor.execute({
      agentPath,
      userMessage,
      referenceFiles: references,
      options: {
        temperature: 0.8, // Higher temperature for creative analysis
        maxTokens: 4096
      }
    });

    return result.content;

  } catch (err) {
    logger.error('Innovation analysis failed', err);
    throw new Error(`创新点分析失败: ${err.message}`);
  }
}

module.exports = { analyzeInnovation };
